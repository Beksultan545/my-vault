use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount, Transfer};

pub mod raydium;
use raydium::*;

declare_id!("Aa8Ke2b7kmjTurhDeVpKDcu9svWQyLx4bsSqmxeAPhhV");

#[program]
pub mod my_vault {
    use super::*;

    pub fn initialize_vault(ctx: Context<InitializeVault>) -> Result<()> {
        let vault = &mut ctx.accounts.vault_state;
        vault.admin = ctx.accounts.admin.key();
        vault.token_mint = ctx.accounts.token_mint.key();
        vault.share_mint = ctx.accounts.share_mint.key();
        vault.token_vault = ctx.accounts.token_vault.key();
        vault.total_tokens = 0;
        vault.bump = ctx.bumps.vault_state;
        Ok(())
    }

    pub fn create_user_card(ctx: Context<CreateUserCard>) -> Result<()> {
        let card = &mut ctx.accounts.user_card;
        card.vault = ctx.accounts.vault_state.key();
        card.owner = ctx.accounts.user.key();
        card.deposited = 0;
        card.bump = ctx.bumps.user_card;
        Ok(())
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, VaultError::ZeroAmount);
        require!(ctx.accounts.vault_state.is_home(), VaultError::FundsBusy);

        // 1. Неше үлес қағазы тиесілі екенін санаймыз
        let shares = shares_for_deposit(
            amount,
            ctx.accounts.share_mint.supply,
            ctx.accounts.vault_state.total_tokens,
        )?;
        require!(shares > 0, VaultError::AmountTooSmall);

        // 2. Тиын баладан қорапқа өтеді, бала өзі қол қояды
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user_tokens.to_account_info(),
                    to: ctx.accounts.token_vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
        )?;

        // 3. Робот үлес қағазын басады, vault_state атынан қол қояды
        let token_mint = ctx.accounts.vault_state.token_mint;
        let bump = [ctx.accounts.vault_state.bump];
        let seeds: &[&[u8]] = &[b"vault", token_mint.as_ref(), &bump];
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    to: ctx.accounts.user_shares.to_account_info(),
                    authority: ctx.accounts.vault_state.to_account_info(),
                },
                &[seeds],
            ),
            shares,
        )?;

        // 4. Есепті жаңартамыз
        let vault = &mut ctx.accounts.vault_state;
        vault.total_tokens = vault
            .total_tokens
            .checked_add(amount)
            .ok_or(VaultError::MathOverflow)?;
        let card = &mut ctx.accounts.user_card;
        card.deposited = card
            .deposited
            .checked_add(amount)
            .ok_or(VaultError::MathOverflow)?;
        Ok(())
    }

    pub fn withdraw(ctx: Context<Withdraw>, shares: u64) -> Result<()> {
        require!(shares > 0, VaultError::ZeroAmount);
        require!(ctx.accounts.vault_state.is_home(), VaultError::FundsBusy);

        // 1. Неше тиын тиесілі екенін санаймыз
        let amount = tokens_for_withdraw(
            shares,
            ctx.accounts.share_mint.supply,
            ctx.accounts.vault_state.total_tokens,
        )?;
        require!(amount > 0, VaultError::AmountTooSmall);

        // 2. Үлес қағазын жыртамыз, бала өзі қол қояды
        token::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    from: ctx.accounts.user_shares.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            shares,
        )?;

        // 3. Тиын қораптан балаға өтеді, робот vault_state атынан қол қояды
        let token_mint = ctx.accounts.vault_state.token_mint;
        let bump = [ctx.accounts.vault_state.bump];
        let seeds: &[&[u8]] = &[b"vault", token_mint.as_ref(), &bump];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.token_vault.to_account_info(),
                    to: ctx.accounts.user_tokens.to_account_info(),
                    authority: ctx.accounts.vault_state.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;

        // 4. Есепті жаңартамыз
        let vault = &mut ctx.accounts.vault_state;
        vault.total_tokens = vault
            .total_tokens
            .checked_sub(amount)
            .ok_or(VaultError::MathOverflow)?;
        Ok(())
    }

    // 12-апта
    pub fn connect_pool(ctx: Context<ConnectPool>) -> Result<()> {
        raydium::connect_pool(ctx)
    }

    pub fn swap<'info>(
        ctx: Context<'_, '_, '_, 'info, Swap<'info>>,
        amount_in: u64,
        min_amount_out: u64,
        a_to_b: bool,
    ) -> Result<()> {
        raydium::swap(ctx, amount_in, min_amount_out, a_to_b)
    }

    // 13-апта
    pub fn open_position(
        ctx: Context<OpenPosition>,
        tick_lower: i32,
        tick_upper: i32,
        liquidity: u128,
        max_a: u64,
        max_b: u64,
    ) -> Result<()> {
        raydium::open_position(ctx, tick_lower, tick_upper, liquidity, max_a, max_b)
    }

    pub fn collect_fees(ctx: Context<ManagePosition>) -> Result<()> {
        raydium::collect_fees(ctx)
    }

    pub fn close_position(ctx: Context<ManagePosition>, min_a: u64, min_b: u64) -> Result<()> {
        raydium::close_position(ctx, min_a, min_b)
    }
}

// Бірінші салушы: үлес = тиын. Кейінгілер: тиын * барлық үлес / барлық тиын
fn shares_for_deposit(amount: u64, total_shares: u64, total_tokens: u64) -> Result<u64> {
    if total_shares == 0 {
        return Ok(amount);
    }
    let shares = (amount as u128)
        .checked_mul(total_shares as u128)
        .and_then(|x| x.checked_div(total_tokens as u128))
        .ok_or(VaultError::MathOverflow)?;
    u64::try_from(shares).map_err(|_| error!(VaultError::MathOverflow))
}

// Қайтару: үлес * барлық тиын / барлық үлес
fn tokens_for_withdraw(shares: u64, total_shares: u64, total_tokens: u64) -> Result<u64> {
    let amount = (shares as u128)
        .checked_mul(total_tokens as u128)
        .and_then(|x| x.checked_div(total_shares as u128))
        .ok_or(VaultError::MathOverflow)?;
    u64::try_from(amount).map_err(|_| error!(VaultError::MathOverflow))
}

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    pub token_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = admin,
        space = 8 + VaultState::INIT_SPACE,
        seeds = [b"vault", token_mint.key().as_ref()],
        bump
    )]
    pub vault_state: Account<'info, VaultState>,

    #[account(
        init,
        payer = admin,
        seeds = [b"shares", vault_state.key().as_ref()],
        bump,
        mint::decimals = token_mint.decimals,
        mint::authority = vault_state
    )]
    pub share_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = admin,
        seeds = [b"tokens", vault_state.key().as_ref()],
        bump,
        token::mint = token_mint,
        token::authority = vault_state
    )]
    pub token_vault: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateUserCard<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    pub vault_state: Account<'info, VaultState>,

    #[account(
        init,
        payer = user,
        space = 8 + UserCard::INIT_SPACE,
        seeds = [b"card", vault_state.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub user_card: Account<'info, UserCard>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    pub user: Signer<'info>,

    #[account(mut, has_one = token_vault, has_one = share_mint)]
    pub vault_state: Account<'info, VaultState>,

    #[account(
        mut,
        seeds = [b"card", vault_state.key().as_ref(), user.key().as_ref()],
        bump = user_card.bump
    )]
    pub user_card: Account<'info, UserCard>,

    #[account(mut)]
    pub token_vault: Account<'info, TokenAccount>,

    #[account(mut)]
    pub share_mint: Account<'info, Mint>,

    #[account(mut, token::mint = vault_state.token_mint, token::authority = user)]
    pub user_tokens: Account<'info, TokenAccount>,

    #[account(mut, token::mint = share_mint, token::authority = user)]
    pub user_shares: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub user: Signer<'info>,

    #[account(mut, has_one = token_vault, has_one = share_mint)]
    pub vault_state: Account<'info, VaultState>,

    #[account(mut)]
    pub token_vault: Account<'info, TokenAccount>,

    #[account(mut)]
    pub share_mint: Account<'info, Mint>,

    #[account(mut, token::mint = vault_state.token_mint, token::authority = user)]
    pub user_tokens: Account<'info, TokenAccount>,

    #[account(mut, token::mint = share_mint, token::authority = user)]
    pub user_shares: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct VaultState {
    pub admin: Pubkey,
    pub token_mint: Pubkey,
    pub share_mint: Pubkey,
    pub token_vault: Pubkey,
    pub total_tokens: u64,
    pub bump: u8,
    // 12–13 апталар: Raydium
    pub pool: Pubkey,
    pub token_mint_b: Pubkey,
    pub token_vault_b: Pubkey,
    pub total_tokens_b: u64,
    pub position_nft: Pubkey,
}

impl VaultState {
    // Тиынның бәрі үйде ме? Дүкенде жүрсе, салу мен алу күте тұрады.
    pub fn is_home(&self) -> bool {
        self.total_tokens_b == 0 && self.position_nft == Pubkey::default()
    }
}

#[account]
#[derive(InitSpace)]
pub struct UserCard {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub deposited: u64,
    pub bump: u8,
}

#[error_code]
pub enum VaultError {
    #[msg("Нөл санын беруге болмайды")]
    ZeroAmount,
    #[msg("Сома тым аз, бір үлеске де жетпейді")]
    AmountTooSmall,
    #[msg("Сан тым үлкен")]
    MathOverflow,
    #[msg("Тиын қазір дүкенде, бастық оны қайтарғанша күтіңіз")]
    FundsBusy,
    #[msg("Бұл басқа дүкен")]
    WrongPool,
    #[msg("Позиция ашық тұр")]
    PositionAlreadyOpen,
    #[msg("Ашық позиция жоқ")]
    NoPosition,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_deposit_is_one_to_one() {
        assert_eq!(shares_for_deposit(100, 0, 0).unwrap(), 100);
    }

    // Методичкадағы мысал: 1000 үлес, 1100 тиын, 110 тиын салсақ, 100 үлес аламыз
    #[test]
    fn late_deposit_gets_fewer_shares() {
        assert_eq!(shares_for_deposit(110, 1000, 1100).unwrap(), 100);
    }

    // Қорап табыс тапқан соң 100 үлеске 110 тиын қайтады
    #[test]
    fn withdraw_includes_profit() {
        assert_eq!(tokens_for_withdraw(100, 1000, 1100).unwrap(), 110);
    }
}
