// 12–13 апталар: робот Raydium дүкенімен жұмыс істейді
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    memo::Memo,
    token::{self, Approve, Mint, Revoke, Token, TokenAccount},
    token_2022::Token2022,
};
use raydium_clmm_cpi::{
    cpi,
    program::RaydiumClmm,
    states::{PersonalPositionState, PoolState, TICK_ARRAY_SIZE},
};

use crate::{VaultError, VaultState};

// ---------- 12-апта: дүкенді қосу ----------

pub fn connect_pool(ctx: Context<ConnectPool>) -> Result<()> {
    let (mint_0, mint_1) = {
        let pool = ctx.accounts.pool.load()?;
        (pool.token_mint_0, pool.token_mint_1)
    };
    let a = ctx.accounts.vault_state.token_mint;
    let b = ctx.accounts.token_mint_b.key();
    require!(
        (a == mint_0 && b == mint_1) || (a == mint_1 && b == mint_0),
        VaultError::WrongPool
    );

    let vault = &mut ctx.accounts.vault_state;
    vault.pool = ctx.accounts.pool.key();
    vault.token_mint_b = b;
    vault.token_vault_b = ctx.accounts.token_vault_b.key();
    Ok(())
}

// ---------- 12-апта: айырбас ----------

pub fn swap<'info>(
    ctx: Context<'_, '_, '_, 'info, Swap<'info>>,
    amount_in: u64,
    min_amount_out: u64,
    a_to_b: bool,
) -> Result<()> {
    require!(amount_in > 0 && min_amount_out > 0, VaultError::ZeroAmount);

    let accounts = &mut *ctx.accounts;
    let before = (accounts.token_vault.amount, accounts.token_vault_b.amount);

    let a = (
        accounts.token_vault.to_account_info(),
        accounts.pool_vault_a.to_account_info(),
        accounts.token_mint.to_account_info(),
    );
    let b = (
        accounts.token_vault_b.to_account_info(),
        accounts.pool_vault_b.to_account_info(),
        accounts.token_mint_b.to_account_info(),
    );
    let (input, output) = if a_to_b { (a, b) } else { (b, a) };

    let token_mint = accounts.vault_state.token_mint;
    let bump = [accounts.vault_state.bump];
    let seeds: &[&[u8]] = &[b"vault", token_mint.as_ref(), &bump];
    cpi::swap_v2(
        CpiContext::new_with_signer(
            accounts.clmm_program.to_account_info(),
            cpi::accounts::SwapSingleV2 {
                payer: accounts.vault_state.to_account_info(),
                amm_config: accounts.amm_config.to_account_info(),
                pool_state: accounts.pool.to_account_info(),
                input_token_account: input.0,
                output_token_account: output.0,
                input_vault: input.1,
                output_vault: output.1,
                observation_state: accounts.observation.to_account_info(),
                token_program: accounts.token_program.to_account_info(),
                token_program_2022: accounts.token_program_2022.to_account_info(),
                memo_program: accounts.memo_program.to_account_info(),
                input_vault_mint: input.2,
                output_vault_mint: output.2,
            },
            &[seeds],
        )
        .with_remaining_accounts(ctx.remaining_accounts.to_vec()),
        amount_in,
        min_amount_out, // дүкен бұдан аз берсе, айырбас болмайды
        0,
        true,
    )?;

    update_totals(
        &mut accounts.vault_state,
        &mut accounts.token_vault,
        &mut accounts.token_vault_b,
        before,
    )
}

// ---------- 13-апта: позиция ашу ----------

pub fn open_position(
    ctx: Context<OpenPosition>,
    tick_lower: i32,
    tick_upper: i32,
    liquidity: u128,
    max_a: u64,
    max_b: u64,
) -> Result<()> {
    require!(liquidity > 0, VaultError::ZeroAmount);

    let accounts = &mut *ctx.accounts;
    let before = (accounts.token_vault.amount, accounts.token_vault_b.amount);
    let (a_is_first, spacing) = {
        let pool = accounts.pool.load()?;
        let first = pool.token_mint_0;
        (first == accounts.vault_state.token_mint, pool.tick_spacing as i32)
    };

    let token_mint = accounts.vault_state.token_mint;
    let bump = [accounts.vault_state.bump];
    let seeds: &[&[u8]] = &[b"vault", token_mint.as_ref(), &bump];

    // Бастық осы бір әрекетте ғана, max_a мен max_b-дан асырмай тиын бере алады.
    // Соңында рұқсат қайтарылып алынады.
    for (from, max) in [
        (accounts.token_vault.to_account_info(), max_a),
        (accounts.token_vault_b.to_account_info(), max_b),
    ] {
        token::approve(
            CpiContext::new_with_signer(
                accounts.token_program.to_account_info(),
                Approve {
                    to: from,
                    delegate: accounts.admin.to_account_info(),
                    authority: accounts.vault_state.to_account_info(),
                },
                &[seeds],
            ),
            max,
        )?;
    }

    let a = (
        accounts.token_vault.to_account_info(),
        accounts.pool_vault_a.to_account_info(),
        accounts.token_mint.to_account_info(),
        max_a,
    );
    let b = (
        accounts.token_vault_b.to_account_info(),
        accounts.pool_vault_b.to_account_info(),
        accounts.token_mint_b.to_account_info(),
        max_b,
    );
    let (first, second) = if a_is_first { (a, b) } else { (b, a) };

    cpi::open_position_with_token22_nft(
        CpiContext::new(
            accounts.clmm_program.to_account_info(),
            cpi::accounts::OpenPositionWithToken22Nft {
                payer: accounts.admin.to_account_info(),
                position_nft_owner: accounts.vault_state.to_account_info(),
                position_nft_mint: accounts.position_nft_mint.to_account_info(),
                position_nft_account: accounts.position_nft_account.to_account_info(),
                pool_state: accounts.pool.to_account_info(),
                protocol_position: accounts.pool.to_account_info(), // ескірген, қолданылмайды
                tick_array_lower: accounts.tick_array_lower.to_account_info(),
                tick_array_upper: accounts.tick_array_upper.to_account_info(),
                personal_position: accounts.personal_position.to_account_info(),
                token_account_0: first.0,
                token_account_1: second.0,
                token_vault_0: first.1,
                token_vault_1: second.1,
                rent: accounts.rent.to_account_info(),
                system_program: accounts.system_program.to_account_info(),
                token_program: accounts.token_program.to_account_info(),
                associated_token_program: accounts.associated_token_program.to_account_info(),
                token_program_2022: accounts.token_program_2022.to_account_info(),
                vault_0_mint: first.2,
                vault_1_mint: second.2,
            },
        ),
        tick_lower,
        tick_upper,
        tick_array_start(tick_lower, spacing),
        tick_array_start(tick_upper, spacing),
        liquidity,
        first.3,
        second.3,
        false,
        None,
    )?;

    for source in [
        accounts.token_vault.to_account_info(),
        accounts.token_vault_b.to_account_info(),
    ] {
        token::revoke(CpiContext::new_with_signer(
            accounts.token_program.to_account_info(),
            Revoke {
                source,
                authority: accounts.vault_state.to_account_info(),
            },
            &[seeds],
        ))?;
    }

    accounts.vault_state.position_nft = accounts.position_nft_mint.key();
    update_totals(
        &mut accounts.vault_state,
        &mut accounts.token_vault,
        &mut accounts.token_vault_b,
        before,
    )
}

// ---------- 13-апта: сыйақы жинау және позицияны жабу ----------

pub fn collect_fees(ctx: Context<ManagePosition>) -> Result<()> {
    // Өтімділікті 0-ге азайтсақ, Raydium тек жиналған сыйақыны береді
    ctx.accounts.decrease_liquidity(0, 0, 0)
}

pub fn close_position(ctx: Context<ManagePosition>, min_a: u64, min_b: u64) -> Result<()> {
    let accounts = &mut *ctx.accounts;
    let liquidity = accounts.personal_position.liquidity;
    accounts.decrease_liquidity(liquidity, min_a, min_b)?;

    let lamports_before = accounts.vault_state.to_account_info().lamports();
    let token_mint = accounts.vault_state.token_mint;
    let bump = [accounts.vault_state.bump];
    let seeds: &[&[u8]] = &[b"vault", token_mint.as_ref(), &bump];
    cpi::close_position(CpiContext::new_with_signer(
        accounts.clmm_program.to_account_info(),
        cpi::accounts::ClosePosition {
            nft_owner: accounts.vault_state.to_account_info(),
            position_nft_mint: accounts.position_nft_mint.to_account_info(),
            position_nft_account: accounts.position_nft_account.to_account_info(),
            personal_position: accounts.personal_position.to_account_info(),
            system_program: accounts.system_program.to_account_info(),
            token_program: accounts.token_program_2022.to_account_info(),
        },
        &[seeds],
    ))?;

    // Позиция орнына төленген SOL бастыққа қайтады, өйткені оны сол төлеген
    let refund = accounts
        .vault_state
        .to_account_info()
        .lamports()
        .saturating_sub(lamports_before);
    accounts.vault_state.sub_lamports(refund)?;
    accounts.admin.add_lamports(refund)?;

    accounts.vault_state.position_nft = Pubkey::default();
    Ok(())
}

impl ManagePosition<'_> {
    fn decrease_liquidity(&mut self, liquidity: u128, min_a: u64, min_b: u64) -> Result<()> {
        let before = (self.token_vault.amount, self.token_vault_b.amount);
        let a_is_first = {
            let pool = self.pool.load()?;
            let first = pool.token_mint_0;
            first == self.vault_state.token_mint
        };
        let a = (
            self.token_vault.to_account_info(),
            self.pool_vault_a.to_account_info(),
            self.token_mint.to_account_info(),
            min_a,
        );
        let b = (
            self.token_vault_b.to_account_info(),
            self.pool_vault_b.to_account_info(),
            self.token_mint_b.to_account_info(),
            min_b,
        );
        let (first, second) = if a_is_first { (a, b) } else { (b, a) };

        let token_mint = self.vault_state.token_mint;
        let bump = [self.vault_state.bump];
        let seeds: &[&[u8]] = &[b"vault", token_mint.as_ref(), &bump];
        cpi::decrease_liquidity_v2(
            CpiContext::new_with_signer(
                self.clmm_program.to_account_info(),
                cpi::accounts::DecreaseLiquidityV2 {
                    nft_owner: self.vault_state.to_account_info(),
                    nft_account: self.position_nft_account.to_account_info(),
                    personal_position: self.personal_position.to_account_info(),
                    pool_state: self.pool.to_account_info(),
                    protocol_position: self.pool.to_account_info(), // ескірген
                    token_vault_0: first.1,
                    token_vault_1: second.1,
                    tick_array_lower: self.tick_array_lower.to_account_info(),
                    tick_array_upper: self.tick_array_upper.to_account_info(),
                    recipient_token_account_0: first.0,
                    recipient_token_account_1: second.0,
                    token_program: self.token_program.to_account_info(),
                    token_program_2022: self.token_program_2022.to_account_info(),
                    memo_program: self.memo_program.to_account_info(),
                    vault_0_mint: first.2,
                    vault_1_mint: second.2,
                },
                &[seeds],
            ),
            liquidity,
            first.3,
            second.3,
        )?;

        update_totals(
            &mut self.vault_state,
            &mut self.token_vault,
            &mut self.token_vault_b,
            before,
        )
    }
}

// ---------- Көмекшілер ----------

// Raydium-нан кейін қорапта нақты не өзгергенін санап, есепке жазамыз
fn update_totals<'info>(
    vault: &mut Account<'info, VaultState>,
    token_vault: &mut Account<'info, TokenAccount>,
    token_vault_b: &mut Account<'info, TokenAccount>,
    before: (u64, u64),
) -> Result<()> {
    token_vault.reload()?;
    token_vault_b.reload()?;
    vault.total_tokens = shifted(vault.total_tokens, before.0, token_vault.amount)?;
    vault.total_tokens_b = shifted(vault.total_tokens_b, before.1, token_vault_b.amount)?;
    Ok(())
}

fn shifted(total: u64, before: u64, after: u64) -> Result<u64> {
    if after >= before {
        total.checked_add(after - before)
    } else {
        total.checked_sub(before - after)
    }
    .ok_or_else(|| error!(VaultError::MathOverflow))
}

// Raydium тиктерді 60-тан топтап сақтайды. Топтың басын табамыз.
fn tick_array_start(tick: i32, spacing: i32) -> i32 {
    let size = spacing * TICK_ARRAY_SIZE;
    tick.div_euclid(size) * size
}

// ---------- Аккаунттар ----------

#[derive(Accounts)]
pub struct ConnectPool<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        mut,
        has_one = admin,
        constraint = vault_state.pool == Pubkey::default() @ VaultError::WrongPool
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    pub pool: AccountLoader<'info, PoolState>,

    pub token_mint_b: Box<Account<'info, Mint>>,

    #[account(
        init,
        payer = admin,
        seeds = [b"tokens_b", vault_state.key().as_ref()],
        bump,
        token::mint = token_mint_b,
        token::authority = vault_state
    )]
    pub token_vault_b: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Swap<'info> {
    pub admin: Signer<'info>,

    #[account(
        mut,
        has_one = admin,
        has_one = pool,
        has_one = token_mint,
        has_one = token_mint_b,
        has_one = token_vault,
        has_one = token_vault_b
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    #[account(mut)]
    pub token_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub token_vault_b: Box<Account<'info, TokenAccount>>,
    pub token_mint: Box<Account<'info, Mint>>,
    pub token_mint_b: Box<Account<'info, Mint>>,

    #[account(mut)]
    pub pool: AccountLoader<'info, PoolState>,
    /// CHECK: Raydium өзі тексереді
    pub amm_config: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub pool_vault_a: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub pool_vault_b: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub observation: UncheckedAccount<'info>,

    pub clmm_program: Program<'info, RaydiumClmm>,
    pub token_program: Program<'info, Token>,
    pub token_program_2022: Program<'info, Token2022>,
    pub memo_program: Program<'info, Memo>,
}

#[derive(Accounts)]
pub struct OpenPosition<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        mut,
        has_one = admin,
        has_one = pool,
        has_one = token_mint,
        has_one = token_mint_b,
        has_one = token_vault,
        has_one = token_vault_b,
        constraint = vault_state.position_nft == Pubkey::default() @ VaultError::PositionAlreadyOpen
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    #[account(mut)]
    pub token_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub token_vault_b: Box<Account<'info, TokenAccount>>,
    pub token_mint: Box<Account<'info, Mint>>,
    pub token_mint_b: Box<Account<'info, Mint>>,

    #[account(mut)]
    pub position_nft_mint: Signer<'info>,
    /// CHECK: Raydium осы жерде жасайды
    #[account(mut)]
    pub position_nft_account: UncheckedAccount<'info>,
    /// CHECK: Raydium осы жерде жасайды
    #[account(mut)]
    pub personal_position: UncheckedAccount<'info>,

    #[account(mut)]
    pub pool: AccountLoader<'info, PoolState>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub pool_vault_a: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub pool_vault_b: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub tick_array_lower: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub tick_array_upper: UncheckedAccount<'info>,

    pub clmm_program: Program<'info, RaydiumClmm>,
    pub token_program: Program<'info, Token>,
    pub token_program_2022: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct ManagePosition<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        mut,
        has_one = admin,
        has_one = pool,
        has_one = token_mint,
        has_one = token_mint_b,
        has_one = token_vault,
        has_one = token_vault_b
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    #[account(mut)]
    pub token_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub token_vault_b: Box<Account<'info, TokenAccount>>,
    pub token_mint: Box<Account<'info, Mint>>,
    pub token_mint_b: Box<Account<'info, Mint>>,

    /// CHECK: мекенжайы vault_state ішінде жазулы
    #[account(mut, address = vault_state.position_nft @ VaultError::NoPosition)]
    pub position_nft_mint: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub position_nft_account: UncheckedAccount<'info>,
    #[account(mut, constraint = personal_position.nft_mint == vault_state.position_nft @ VaultError::NoPosition)]
    pub personal_position: Box<Account<'info, PersonalPositionState>>,

    #[account(mut)]
    pub pool: AccountLoader<'info, PoolState>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub pool_vault_a: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub pool_vault_b: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub tick_array_lower: UncheckedAccount<'info>,
    /// CHECK: Raydium өзі тексереді
    #[account(mut)]
    pub tick_array_upper: UncheckedAccount<'info>,

    pub clmm_program: Program<'info, RaydiumClmm>,
    pub token_program: Program<'info, Token>,
    pub token_program_2022: Program<'info, Token2022>,
    pub memo_program: Program<'info, Memo>,
    pub system_program: Program<'info, System>,
}
