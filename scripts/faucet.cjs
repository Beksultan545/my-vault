// Сайтты сынайтын адамға 100 TOKEN_A және 0.05 devnet SOL жібереді.
// Іске қосу: node scripts/faucet.cjs ӘМИЯН_АДРЕСІ [TOKEN_A саны]
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } = require("@solana/web3.js");
const { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } = require("@solana/spl-token");

async function main() {
  const [address, amountText = "100"] = process.argv.slice(2);
  const amount = Number(amountText);
  if (!address || !Number.isInteger(amount) || amount < 1 || amount > 10000)
    throw new Error("Былай жазыңыз: node scripts/faucet.cjs ӘМИЯН_АДРЕСІ 100");
  const to = new PublicKey(address);
  const RPC = process.env.RPC || "https://api.devnet.solana.com";
  const local = /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(RPC);
  const connection = new Connection(RPC, "confirmed");
  if (!local && (await connection.getGenesisHash()) !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG")
    throw new Error("Бұл devnet емес");
  const pool = JSON.parse(fs.readFileSync(path.join(__dirname, "..", local ? "pool.local.json" : "pool.json"), "utf8"));
  const wallet = process.env.WALLET || path.join(os.homedir(), ".config/solana/id.json");
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(wallet, "utf8"))));
  const mint = new PublicKey(pool.tokenA);
  const target = getAssociatedTokenAddressSync(mint, to);
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: to, lamports: 50_000_000 }),
    createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, target, to, mint),
    createTransferInstruction(getAssociatedTokenAddressSync(mint, admin.publicKey), target, admin.publicKey, BigInt(amount) * 1_000_000n)
  );
  const id = await sendAndConfirmTransaction(connection, tx, [admin], { commitment: "confirmed" });
  console.log(`✔ ${amount} TOKEN_A және 0.05 SOL жіберілді`);
  console.log(`https://explorer.solana.com/tx/${id}?cluster=devnet`);
}
main().then(() => process.exit(0), (error) => { console.error("ҚАТЕ:", error.message || error); process.exit(1); });
