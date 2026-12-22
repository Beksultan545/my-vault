import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { createMint, getAccount, getMint } from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { assert } from "chai";
import { MyVault } from "../target/types/my_vault";

describe("8-апта: қорап пен карточка", () => {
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

  it("робот қорап жасайды", async () => {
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

  it("әр баланың өз карточкасы бар", async () => {
    for (const user of [userA, userB]) {
      await openCard(user);
      const card = await program.account.userCard.fetch(cardOf(user.publicKey));
      assert.ok(card.owner.equals(user.publicKey));
      assert.ok(card.vault.equals(vaultState));
      assert.equal(card.deposited.toNumber(), 0);
    }
    assert.notOk(cardOf(userA.publicKey).equals(cardOf(userB.publicKey)));
  });

  it("бір балаға екінші карточка берілмейді", async () => {
    let message = "";
    try {
      await openCard(userA);
    } catch (e) {
      message = String(e);
    }
    assert.include(message, "already in use");
  });
});