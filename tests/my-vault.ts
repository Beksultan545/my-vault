import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { createAccount, createMint, getAccount, getMint, mintTo, transfer } from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { assert } from "chai";
import { MyVault } from "../target/types/my_vault";

describe("Liquidity Vault", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.myVault as Program<MyVault>;
  const admin = (provider.wallet as anchor.Wallet).payer;
  const userA = Keypair.generate();
  const userB = Keypair.generate();

  let tokenMint: PublicKey;
  let vaultState: PublicKey;
  let shareMint: PublicKey;
  let tokenVault: PublicKey;
  const wallets = new Map<Keypair, { tokens: PublicKey; shares: PublicKey }>();
  const UNIT = 1_000_000;

  const pda = (...seeds: Buffer[]) =>
    PublicKey.findProgramAddressSync(seeds, program.programId)[0];

  const cardOf = (user: PublicKey) =>
    pda(Buffer.from("card"), vaultState.toBuffer(), user.toBuffer());

  const openCard = (user: Keypair) =>
    program.methods
      .createUserCard()
      .accountsPartial({ user: user.publicKey, vaultState })
      .signers([user])
      .rpc();

  const deposit = (user: Keypair, amount: number) =>
    program.methods
      .deposit(new anchor.BN(amount))
      .accountsPartial({
        user: user.publicKey,
        vaultState,
        userTokens: wallets.get(user)!.tokens,
        userShares: wallets.get(user)!.shares,
      })
      .signers([user])
      .rpc();

  const withdraw = (user: Keypair, shares: number) =>
    program.methods
      .withdraw(new anchor.BN(shares))
      .accountsPartial({
        user: user.publicKey,
        vaultState,
        userTokens: wallets.get(user)!.tokens,
        userShares: wallets.get(user)!.shares,
      })
      .signers([user])
      .rpc();

  const errorOf = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (e) {
      return String(e);
    }
    return "қате шықпады";
  };

  before(async () => {
    const tx = new Transaction();
    for (const user of [userA, userB]) {
      tx.add(
        SystemProgram.transfer({
          fromPubkey: admin.publicKey,
          toPubkey: user.publicKey,
          lamports: 10_000_000,
        })
      );
    }
    await provider.sendAndConfirm(tx);

    tokenMint = await createMint(provider.connection, admin, admin.publicKey, null, 6);
    vaultState = pda(Buffer.from("vault"), tokenMint.toBuffer());
    shareMint = pda(Buffer.from("shares"), vaultState.toBuffer());
    tokenVault = pda(Buffer.from("tokens"), vaultState.toBuffer());
  });

  it("8-апта: робот қорап жасайды", async () => {
    await program.methods
      .initializeVault()
      .accountsPartial({ admin: admin.publicKey, tokenMint })
      .rpc();

    const vault = await program.account.vaultState.fetch(vaultState);
    assert.ok(vault.admin.equals(admin.publicKey));
    assert.ok(vault.tokenMint.equals(tokenMint));
    assert.equal(vault.totalTokens.toNumber(), 0);

    const mint = await getMint(provider.connection, shareMint);
    assert.ok(mint.mintAuthority!.equals(vaultState), "станокты робот басқаруы керек");

    const box = await getAccount(provider.connection, tokenVault);
    assert.ok(box.owner.equals(vaultState), "қорапты робот басқаруы керек");
  });

  it("8-апта: әр баланың өз карточкасы бар", async () => {
    for (const user of [userA, userB]) {
      await openCard(user);
      const card = await program.account.userCard.fetch(cardOf(user.publicKey));
      assert.ok(card.owner.equals(user.publicKey));
      assert.ok(card.vault.equals(vaultState));
      assert.equal(card.deposited.toNumber(), 0);
    }
    assert.notOk(cardOf(userA.publicKey).equals(cardOf(userB.publicKey)));
  });

  it("8-апта: бір балаға екінші карточка берілмейді", async () => {
    let message = "";
    try {
      await openCard(userA);
    } catch (e) {
      message = String(e);
    }
    assert.include(message, "already in use");
  });

  it("9-апта: екі бала тиын салып, үлес алады", async () => {
    for (const [user, amount] of [[userA, 100], [userB, 50]] as [Keypair, number][]) {
      const tokens = await createAccount(provider.connection, admin, tokenMint, user.publicKey);
      const shares = await createAccount(provider.connection, admin, shareMint, user.publicKey);
      await mintTo(provider.connection, admin, tokenMint, tokens, admin, 1000 * UNIT);
      wallets.set(user, { tokens, shares });

      await deposit(user, amount * UNIT);

      const got = await getAccount(provider.connection, shares);
      assert.equal(Number(got.amount), amount * UNIT);
      const card = await program.account.userCard.fetch(cardOf(user.publicKey));
      assert.equal(card.deposited.toNumber(), amount * UNIT);
    }

    const vault = await program.account.vaultState.fetch(vaultState);
    assert.equal(vault.totalTokens.toNumber(), 150 * UNIT);
    const box = await getAccount(provider.connection, tokenVault);
    assert.equal(Number(box.amount), 150 * UNIT);
  });

  it("9-апта: нөл тиын салуға болмайды", async () => {
    let message = "";
    try {
      await deposit(userA, 0);
    } catch (e) {
      message = String(e);
    }
    assert.include(message, "ZeroAmount");
  });

  it("10-апта: A 40 үлес қайтарып, 40 тиын алады", async () => {
    await withdraw(userA, 40 * UNIT);

    const { tokens, shares } = wallets.get(userA)!;
    assert.equal(Number((await getAccount(provider.connection, tokens)).amount), 940 * UNIT);
    assert.equal(Number((await getAccount(provider.connection, shares)).amount), 60 * UNIT);
    const vault = await program.account.vaultState.fetch(vaultState);
    assert.equal(vault.totalTokens.toNumber(), 110 * UNIT);
  });

  it("10-апта: B бәрін қайтарып алады", async () => {
    await withdraw(userB, 50 * UNIT);

    const { tokens, shares } = wallets.get(userB)!;
    assert.equal(Number((await getAccount(provider.connection, tokens)).amount), 1000 * UNIT);
    assert.equal(Number((await getAccount(provider.connection, shares)).amount), 0);
    const box = await getAccount(provider.connection, tokenVault);
    assert.equal(Number(box.amount), 60 * UNIT);
  });

  it("10-апта: нөл немесе өзінде жоқ үлесті қайтара алмайды", async () => {
    assert.include(await errorOf(() => withdraw(userA, 0)), "ZeroAmount");
    assert.include(await errorOf(() => withdraw(userA, 61 * UNIT)), "insufficient funds");
  });

  it("10-апта: бастық қораптан тиын ала алмайды", async () => {
    const adminTokens = await createAccount(provider.connection, admin, tokenMint, admin.publicKey);
    const message = await errorOf(() =>
      transfer(provider.connection, admin, tokenVault, adminTokens, admin, 1)
    );
    assert.include(message, "owner does not match");
    const box = await getAccount(provider.connection, tokenVault);
    assert.equal(Number(box.amount), 60 * UNIT);
  });
});
