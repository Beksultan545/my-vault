// 8–13 апталардың толық хикаясы: салу, алу, айырбас, позиция, сыйақы, ребаланс.
// Іске қосу: node scripts/demo.cjs
// Әр қадам demo.json файлына жазылады. Үзілсе, қайта қоссаңыз жалғастырады.
const fs = require("fs");
const os = require("os");
const path = require("path");
const anchor = require("@coral-xyz/anchor");
const BN = require("bn.js");
const {
  ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionMessage, VersionedTransaction, LAMPORTS_PER_SOL,
} = require("@solana/web3.js");
const {
  AccountLayout, TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction, getAssociatedTokenAddressSync,
} = require("@solana/spl-token");
const { ClmmInstrument, PoolInfoLayout } = require("@raydium-io/raydium-sdk-v2");

const RPC = process.env.RPC || "https://api.devnet.solana.com";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(RPC);
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const ROOT = path.join(__dirname, "..");
const json = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
const FILE = path.join(ROOT, LOCAL ? "demo.local.json" : "demo.json");
const POOL = json(LOCAL ? "pool.local.json" : "pool.json");
const CLMM = new PublicKey("DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH");
const UNIT = 1_000_000;

const state = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : { steps: {} };
const save = () => fs.writeFileSync(FILE, JSON.stringify(state, null, 2) + "\n");
const key = (x) => new PublicKey(x);
const show = (raw) => (Number(raw) / UNIT).toFixed(6);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

const wallet = new anchor.Wallet(Keypair.fromSecretKey(Uint8Array.from(JSON.parse(
  fs.readFileSync(process.env.WALLET || path.join(os.homedir(), ".config/solana/id.json"), "utf8")
))));
const admin = wallet.payer;
const connection = new Connection(RPC, "confirmed");
const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
const program = new anchor.Program(json("target/idl/my_vault.json"), provider);

const mintA = key(POOL.tokenA), mintB = key(POOL.tokenB), pool = key(POOL.pool);
const poolVaultA = key(POOL.poolVaultA), poolVaultB = key(POOL.poolVaultB);
const pda = (programId, ...seeds) => PublicKey.findProgramAddressSync(seeds, programId)[0];
const seed = (text) => Buffer.from(text);
const vaultState = pda(program.programId, seed("vault"), mintA.toBuffer());
const shareMint = pda(program.programId, seed("shares"), vaultState.toBuffer());
const tokenVault = pda(program.programId, seed("tokens"), vaultState.toBuffer());
const tokenVaultB = pda(program.programId, seed("tokens_b"), vaultState.toBuffer());
const userCard = pda(program.programId, seed("card"), vaultState.toBuffer(), admin.publicKey.toBuffer());
const adminA = getAssociatedTokenAddressSync(mintA, admin.publicKey);
const adminB = getAssociatedTokenAddressSync(mintB, admin.publicKey);
const adminShares = getAssociatedTokenAddressSync(shareMint, admin.publicKey);
const TOKEN_2022 = { tokenProgram2022: TOKEN_2022_PROGRAM_ID };
const MEMO = { memoProgram: key("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr") };

// ---------- Raydium туралы көмекшілер ----------
const spacing = POOL.tickSpacing;
const arrayStart = (tick) => Math.floor(tick / (spacing * 60)) * spacing * 60;
const tickArray = (start) => {
  const index = Buffer.alloc(4);
  index.writeInt32BE(start);
  return pda(CLMM, seed("tick_array"), pool.toBuffer(), index);
};
const tickAt = (price) => Math.round(Math.log(price) / Math.log(1.0001) / spacing) * spacing;
const rootAt = (tick) => Math.pow(1.0001, tick / 2);

async function market() {
  const info = PoolInfoLayout.decode((await connection.getAccountInfo(pool)).data);
  const root = Number(info.sqrtPriceX64.toString()) / 2 ** 64;
  return { price: root * root, root, tick: info.tickCurrent };
}
// Баға қай жаққа жылжыса, сол жақтағы тик топтары керек
async function swapArrays(aToB) {
  const now = arrayStart((await market()).tick);
  const step = spacing * 60 * (aToB ? -1 : 1);
  const all = [now, now + step, now + 2 * step].map(tickArray);
  const infos = await connection.getMultipleAccountsInfo(all);
  return all.filter((_, i) => infos[i]);
}
async function balances() {
  const infos = await connection.getMultipleAccountsInfo([tokenVault, tokenVaultB]);
  return infos.map((x) => (x ? AccountLayout.decode(x.data).amount : 0n));
}

// ---------- Транзакция ----------
async function send(instructions, signers = [], options = {}) {
  const latest = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: admin.publicKey, ...latest }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ...instructions
  );
  tx.sign(admin, ...signers);
  const id = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: !!options.mayFail });
  const value = await connection.confirmTransaction({ signature: id, ...latest }, "confirmed").then((r) => r.value, (e) => { if (e?.InstructionError) return { err: e }; throw e; });
  if (value.err && !options.mayFail) throw new Error(`${id}: ${JSON.stringify(value.err)}`);
  return { tx: id, err: value.err };
}
// Алдымен "ойша" орындап көреміз: қорап неше тиын алады?
async function preview(instruction, signers = []) {
  const before = await balances();
  const message = new TransactionMessage({
    payerKey: admin.publicKey,
    recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), instruction],
  }).compileToLegacyMessage();
  const { value } = await connection.simulateTransaction(new VersionedTransaction(message), {
    sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed",
    accounts: { encoding: "base64", addresses: [tokenVault.toBase58(), tokenVaultB.toBase58()] },
  });
  if (value.err) throw new Error(`Алдын ала тексеру өтпеді: ${JSON.stringify(value.err)}\n${(value.logs || []).join("\n")}`);
  return value.accounts.map((x, i) =>
    AccountLayout.decode(Buffer.from(x.data[0], "base64")).amount - before[i]);
}
const less1 = (amount) => new BN(((amount * 99n) / 100n).toString()); // 1% қор

// ---------- Робот әрекеттері ----------
const swapIx = async (amount, min, aToB) =>
  program.methods.swap(new BN(amount.toString()), new BN(min.toString()), aToB)
    .accountsPartial({
      admin: admin.publicKey, vaultState, tokenVault, tokenVaultB, tokenMint: mintA, tokenMintB: mintB,
      pool, ammConfig: key(POOL.ammConfig), poolVaultA, poolVaultB, observation: key(POOL.observation),
      clmmProgram: CLMM, ...TOKEN_2022, ...MEMO,
    })
    .remainingAccounts((await swapArrays(aToB)).map((pubkey) => ({ pubkey, isSigner: false, isWritable: true })))
    .instruction();

async function vaultSwap(amount, aToB) {
  const change = await preview(await swapIx(amount, 1, aToB));
  const expected = change[aToB ? 1 : 0];
  const min = less1(expected);
  const priceBefore = (await market()).price;
  const { tx } = await send([await swapIx(amount, min, aToB)]);
  const priceAfter = (await market()).price;
  return { tx, amountIn: show(amount), expected: show(expected), min: show(min), priceBefore, priceAfter };
}

const positionAccounts = (position) => ({
  admin: admin.publicKey, vaultState, tokenVault, tokenVaultB, tokenMint: mintA, tokenMintB: mintB,
  positionNftMint: key(position.nft),
  positionNftAccount: getAssociatedTokenAddressSync(key(position.nft), vaultState, true, TOKEN_2022_PROGRAM_ID),
  personalPosition: pda(CLMM, seed("position"), key(position.nft).toBuffer()),
  pool, poolVaultA, poolVaultB,
  tickArrayLower: tickArray(arrayStart(position.tickLower)),
  tickArrayUpper: tickArray(arrayStart(position.tickUpper)),
  clmmProgram: CLMM, ...TOKEN_2022,
});

async function openPosition() {
  const { price, root, tick } = await market();
  const position = { tickLower: tickAt(price * 0.95), tickUpper: tickAt(price * 1.05) };
  if (!(position.tickLower < tick && tick < position.tickUpper)) throw new Error("Диапазон қате");
  const [haveA, haveB] = (await balances()).map(Number);
  // Екі тиынның қайсысы бұрын таусылса, өтімділік соған байланысты
  const low = rootAt(position.tickLower), high = rootAt(position.tickUpper);
  const liquidity = Math.floor(0.98 * Math.min(haveA / (1 / root - 1 / high), haveB / (root - low)));
  const needA = liquidity * (1 / root - 1 / high), needB = liquidity * (root - low);
  const nft = Keypair.generate();
  position.nft = nft.publicKey.toBase58();
  const ix = await program.methods
    .openPosition(position.tickLower, position.tickUpper, new BN(liquidity.toString()),
      new BN(Math.ceil(needA * 1.01)), new BN(Math.ceil(needB * 1.01)))
    .accountsPartial(positionAccounts(position)).instruction();
  const before = await balances();
  const { tx } = await send([ix], [nft]);
  const after = await balances();
  return {
    tx, ...position, price, priceLower: low * low, priceUpper: high * high,
    putA: show(before[0] - after[0]), putB: show(before[1] - after[1]),
  };
}
async function collect(position) {
  const before = await balances();
  const { tx } = await send([await program.methods.collectFees()
    .accountsPartial({ ...positionAccounts(position), ...MEMO }).instruction()]);
  const after = await balances();
  return { tx, feesA: show(after[0] - before[0]), feesB: show(after[1] - before[1]) };
}
async function close(position) {
  const build = (a, b) => program.methods.closePosition(a, b)
    .accountsPartial({ ...positionAccounts(position), ...MEMO }).instruction();
  const [a, b] = await preview(await build(new BN(0), new BN(0)));
  const before = await balances();
  const { tx } = await send([await build(less1(a), less1(b))]);
  const after = await balances();
  return { tx, price: (await market()).price, backA: show(after[0] - before[0]), backB: show(after[1] - before[1]) };
}

// ---------- Басқа сатып алушы (бөлек әмиян) ----------
const trader = Keypair.generate();
const traderA = getAssociatedTokenAddressSync(mintA, trader.publicKey);
const traderB = getAssociatedTokenAddressSync(mintB, trader.publicKey);
const fundTrader = (a, b) => [
  createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, traderA, trader.publicKey, mintA),
  createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, traderB, trader.publicKey, mintB),
  createTransferInstruction(adminA, traderA, admin.publicKey, BigInt(a) * BigInt(UNIT)),
  createTransferInstruction(adminB, traderB, admin.publicKey, BigInt(b) * BigInt(UNIT)),
];
async function traderSwap(amount, aToB) {
  const pick = (a, b) => (aToB ? [a, b] : [b, a]);
  const [fromAcc, toAcc] = pick(traderA, traderB);
  const [fromVault, toVault] = pick(poolVaultA, poolVaultB);
  const [fromMint, toMint] = pick(mintA, mintB);
  return ClmmInstrument.swapInstruction(
    CLMM, trader.publicKey, pool, key(POOL.ammConfig), fromAcc, toAcc, fromVault, toVault,
    fromMint, toMint, await swapArrays(aToB), key(POOL.observation),
    new BN((BigInt(amount) * BigInt(UNIT)).toString()), new BN(1), new BN(0), true, key(POOL.bitmap)
  );
}

// ---------- Хикая ----------
async function step(name, title, action) {
  if (state.steps[name]) return console.log(`• ${title} (бұрын жасалған)`);
  state.steps[name] = await action();
  save();
  const { tx, ...rest } = state.steps[name];
  console.log(`✔ ${title}`);
  const text = Object.entries(rest).filter(([, v]) => typeof v !== "object")
    .map(([k, v]) => `${k}=${typeof v === "number" ? +v.toFixed(6) : v}`).join("  ");
  if (text) console.log(`   ${text}`);
  if (!LOCAL) await pause(1500); // devnet серверін шаршатпаймыз
}

async function main() {
  if (!LOCAL && (await connection.getGenesisHash()) !== DEVNET_GENESIS) throw new Error("Бұл devnet емес");
  if (Buffer.compare(mintA.toBuffer(), mintB.toBuffer()) > 0) throw new Error("TOKEN_A бірінші болуы керек");
  if (!(await connection.getAccountInfo(program.programId))) throw new Error("Робот бұл желіде жоқ. Алдымен anchor deploy жасаңыз.");
  const startSol = await connection.getBalance(admin.publicKey);
  const token = { user: admin.publicKey, vaultState, tokenVault, shareMint, userTokens: adminA, userShares: adminShares };
  const s = state.steps;

  await step("vault", "8-апта: қорап жасалды", async () =>
    send([await program.methods.initializeVault().accountsPartial({ admin: admin.publicKey, tokenMint: mintA }).instruction()]));
  await step("card", "8-апта: карточка ашылды", async () =>
    send([await program.methods.createUserCard().accountsPartial({ user: admin.publicKey, vaultState }).instruction()]));
  await step("deposit", "9-апта: 1000 TOKEN_A салынды", async () =>
    send([
      createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, adminShares, admin.publicKey, shareMint),
      await program.methods.deposit(new BN(1000 * UNIT)).accountsPartial({ ...token, userCard }).instruction(),
    ]));
  await step("withdraw", "10-апта: 100 үлес қайтарылды", async () =>
    send([await program.methods.withdraw(new BN(100 * UNIT)).accountsPartial(token).instruction()]));
  await step("connect", "12-апта: дүкен қосылды", async () =>
    send([await program.methods.connectPool()
      .accountsPartial({ admin: admin.publicKey, vaultState, pool, tokenMintB: mintB, tokenVaultB }).instruction()]));
  await step("swap", "12-апта: 450 TOKEN_A айырбасталды", () => vaultSwap(450 * UNIT, true));
  await step("slippage", "12-апта: тым жоғары минимум қойылды, дүкен бас тартты", async () => {
    const amount = 10 * UNIT;
    const expected = (await preview(await swapIx(amount, 1, true)))[1];
    const { tx, err } = await send([await swapIx(amount, expected * 2n, true)], [], { mayFail: true });
    if (!err) throw new Error("Бұл айырбас өтпеуі керек еді");
    return { tx, expected: show(expected), min: show(expected * 2n), error: JSON.stringify(err) };
  });

  await step("open1", "13-апта: позиция ашылды (±5%)", openPosition);
  await step("trades", "13-апта: басқа әмиян екі рет айырбас жасады", async () =>
    send([...fundTrader(1000, 1000), await traderSwap(1000, true), await traderSwap(1000, false)], [trader]));
  await step("collect", "13-апта: сыйақы жиналды", () => collect(s.open1));
  await step("push", "13-апта: үлкен айырбас бағаны диапазоннан шығарды", async () => {
    const before = await market();
    let size = 2000, tx;
    // Баға төменгі шектен түскенше сатамыз
    for (let i = 0; i < 12 && (await market()).tick >= s.open1.tickLower; i++) {
      ({ tx } = await send([...fundTrader(size, 0), await traderSwap(size, true)], [trader]));
    }
    const after = await market();
    if (after.tick >= s.open1.tickLower) throw new Error("Баға диапазоннан шықпады");
    return { tx, priceBefore: before.price, priceAfter: after.price, priceLower: s.open1.priceLower };
  });
  await step("close1", "13-апта: ескі позиция жабылды", () => close(s.open1));
  await step("rebalance", "13-апта: екі тиын қайта теңестірілді", async () => {
    const [a] = await balances();
    return vaultSwap(a / 2n, true);
  });
  await step("open2", "13-апта: жаңа баға маңынан жаңа позиция ашылды", openPosition);
  await step("close2", "13-апта: жаңа позиция жабылды", () => close(s.open2));
  await step("home", "13-апта: TOKEN_B түгел TOKEN_A-ға қайтарылды", async () => vaultSwap((await balances())[1], false));
  await step("exit", "Соңы: 100 үлес қайтарылды, қорап қайта ашық", async () => {
    const before = (await balances())[0];
    const { tx } = await send([await program.methods.withdraw(new BN(100 * UNIT)).accountsPartial(token).instruction()]);
    return { tx, got: show(before - (await balances())[0]) };
  });

  const vault = await program.account.vaultState.fetch(vaultState);
  const [a, b] = await balances();
  if (vault.totalTokens.toString() !== a.toString() || vault.totalTokensB.toString() !== b.toString())
    throw new Error("Қағаздағы есеп пен қораптағы тиын сәйкес емес");
  console.log(`\nҚорапта: ${show(a)} TOKEN_A, ${show(b)} TOKEN_B. Есеп дұрыс.`);
  Object.assign(state, {
    program: program.programId.toBase58(), vaultState: vaultState.toBase58(), shareMint: shareMint.toBase58(),
    tokenVault: tokenVault.toBase58(), tokenVaultB: tokenVaultB.toBase58(), userCard: userCard.toBase58(),
  });
  save();
  if (!LOCAL) {
    console.log(`\nРобот: https://explorer.solana.com/address/${state.program}?cluster=devnet`);
    for (const [name, value] of Object.entries(state.steps))
      console.log(`${name}: https://explorer.solana.com/tx/${value.tx}?cluster=devnet`);
  }
  console.log(`\nЖұмсалды: ${((startSol - (await connection.getBalance(admin.publicKey))) / LAMPORTS_PER_SOL).toFixed(4)} SOL. Бәрі ${path.basename(FILE)} ішінде.`);
}

main().then(() => process.exit(0), (error) => {
  console.error("\nҚАТЕ:", error.message || error);
  if (error.logs) console.error(error.logs.join("\n"));
  process.exit(1);
});
