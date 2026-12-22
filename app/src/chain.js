// Блокчейнмен сөйлесетін бөлік: күйді оқу және транзакция жасау
import { BN, Program } from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction,
  TransactionMessage, VersionedTransaction,
} from "@solana/web3.js";
import {
  AccountLayout, MintLayout, TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import idl from "./idl.json";
import POOL from "./pool.json";

const RPC = import.meta.env.VITE_RPC || "https://api.devnet.solana.com";
export const connection = new Connection(RPC, "confirmed");
const program = new Program(idl, { connection });

const CLMM = new PublicKey("DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH");
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const NO_NFT = PublicKey.default.toBase58();
const mintA = new PublicKey(POOL.tokenA);
const mintB = new PublicKey(POOL.tokenB);
const pool = new PublicKey(POOL.pool);
const pda = (programId, ...seeds) => PublicKey.findProgramAddressSync(seeds, programId)[0];
const seed = (text) => Buffer.from(text);
const mine = (...seeds) => pda(program.programId, ...seeds);

export const programId = program.programId;
export const vaultState = mine(seed("vault"), mintA.toBuffer());
const shareMint = mine(seed("shares"), vaultState.toBuffer());
const tokenVault = mine(seed("tokens"), vaultState.toBuffer());
const tokenVaultB = mine(seed("tokens_b"), vaultState.toBuffer());
const cardOf = (user) => mine(seed("card"), vaultState.toBuffer(), user.toBuffer());
const ata = (mint, owner) => getAssociatedTokenAddressSync(mint, owner);

// ---------- Сандар (токенде 6 ондық таңба) ----------
export const UNIT = 1_000_000n;
export function parseAmount(text) {
  const clean = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,6})?$/.test(clean)) return null;
  const [whole, part = ""] = clean.split(".");
  const value = BigInt(whole) * UNIT + BigInt(part.padEnd(6, "0"));
  return value > 0n && value < 2n ** 64n ? value : null;
}
export function format(raw) {
  const value = BigInt(raw);
  const part = (value % UNIT).toString().padStart(6, "0").replace(/0+$/, "");
  const whole = (value / UNIT).toString().replace(/\B(?=(\d{3})+$)/g, " ");
  return part ? `${whole}.${part}` : whole;
}
export const explorer = (kind, id) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
const bn = (value) => new BN(value.toString());

// ---------- Күйді оқу ----------
const amountOf = (info) => (info ? AccountLayout.decode(info.data).amount : 0n);
const tickPrice = (tick) => Math.pow(1.0001, tick);

function readMarket(data) {
  const low = data.readBigUInt64LE(253), high = data.readBigUInt64LE(261);
  const root = Number((high << 64n) | low) / 2 ** 64;
  return { root, price: root * root, tick: data.readInt32LE(269), spacing: data.readUInt16LE(235) };
}

export async function loadState(owner) {
  const keys = [vaultState, shareMint, pool];
  if (owner) keys.push(owner, cardOf(owner), ata(mintA, owner), ata(shareMint, owner));
  const [vaultInfo, mintInfo, poolInfo, wallet, card, tokens, shares] =
    await connection.getMultipleAccountsInfo(keys);
  if (!vaultInfo || !mintInfo || !poolInfo) throw new Error("Қорап бұл желіде табылмады");

  const vault = program.coder.accounts.decode("vaultState", vaultInfo.data);
  const nft = vault.positionNft.toBase58();
  const state = {
    admin: vault.admin.toBase58(),
    totalA: BigInt(vault.totalTokens.toString()),
    totalB: BigInt(vault.totalTokensB.toString()),
    supply: MintLayout.decode(mintInfo.data).supply,
    market: readMarket(poolInfo.data),
    position: null,
    user: owner && {
      sol: (wallet?.lamports ?? 0) / 1e9,
      hasCard: !!card,
      tokens: amountOf(tokens),
      shares: amountOf(shares),
    },
  };
  if (nft !== NO_NFT) {
    const info = await connection.getAccountInfo(personalPosition(new PublicKey(nft)));
    if (!info) throw new Error("Позиция табылмады, бетті жаңартыңыз");
    const tickLower = info.data.readInt32LE(73), tickUpper = info.data.readInt32LE(77);
    state.position = {
      nft, tickLower, tickUpper,
      priceLower: tickPrice(tickLower), priceUpper: tickPrice(tickUpper),
      inRange: tickLower <= state.market.tick && state.market.tick < tickUpper,
    };
  }
  state.isHome = state.totalB === 0n && !state.position;
  return state;
}

// ---------- Пайдаланушы ----------
export async function depositIxs(user, amount, hasCard) {
  const ixs = [createAssociatedTokenAccountIdempotentInstruction(user, ata(shareMint, user), user, shareMint)];
  if (!hasCard)
    ixs.push(await program.methods.createUserCard()
      .accountsPartial({ user, vaultState, userCard: cardOf(user) }).instruction());
  ixs.push(await program.methods.deposit(bn(amount)).accountsPartial({
    user, vaultState, userCard: cardOf(user), tokenVault, shareMint,
    userTokens: ata(mintA, user), userShares: ata(shareMint, user),
  }).instruction());
  return ixs;
}
export async function withdrawIxs(user, shares) {
  return [
    createAssociatedTokenAccountIdempotentInstruction(user, ata(mintA, user), user, mintA),
    await program.methods.withdraw(bn(shares)).accountsPartial({
      user, vaultState, tokenVault, shareMint,
      userTokens: ata(mintA, user), userShares: ata(shareMint, user),
    }).instruction(),
  ];
}

// ---------- Әкімші: Raydium ----------
const tickArray = (start) => {
  const index = Buffer.alloc(4);
  index.writeInt32BE(start);
  return pda(CLMM, seed("tick_array"), pool.toBuffer(), index);
};
const arrayStart = (tick, spacing) => Math.floor(tick / (spacing * 60)) * spacing * 60;
const personalPosition = (nft) => pda(CLMM, seed("position"), nft.toBuffer());

const raydium = (admin) => ({
  admin, vaultState, tokenVault, tokenVaultB, tokenMint: mintA, tokenMintB: mintB, pool,
  poolVaultA: new PublicKey(POOL.poolVaultA), poolVaultB: new PublicKey(POOL.poolVaultB),
  clmmProgram: CLMM, tokenProgram2022: TOKEN_2022_PROGRAM_ID,
});
const positionAccounts = (admin, nft, lower, upper, spacing) => ({
  ...raydium(admin),
  positionNftMint: nft,
  positionNftAccount: getAssociatedTokenAddressSync(nft, vaultState, true, TOKEN_2022_PROGRAM_ID),
  personalPosition: personalPosition(nft),
  tickArrayLower: tickArray(arrayStart(lower, spacing)),
  tickArrayUpper: tickArray(arrayStart(upper, spacing)),
});

// Транзакцияны "ойша" орындап, қорапқа қанша токен түсетінін білеміз
async function preview(payer, instruction) {
  const addresses = [tokenVault, tokenVaultB];
  const before = (await connection.getMultipleAccountsInfo(addresses)).map(amountOf);
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), instruction],
  }).compileToLegacyMessage();
  const { value } = await connection.simulateTransaction(new VersionedTransaction(message), {
    sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed",
    accounts: { encoding: "base64", addresses: addresses.map((x) => x.toBase58()) },
  });
  if (value.err) throw Object.assign(new Error(JSON.stringify(value.err)), { logs: value.logs });
  return value.accounts.map((x, i) =>
    AccountLayout.decode(Buffer.from(x.data[0], "base64")).amount - before[i]);
}
const less1 = (amount) => (amount * 99n) / 100n; // 1% slippage қоры

export async function swapPlan(admin, amount, aToB, market) {
  const now = arrayStart(market.tick, market.spacing);
  const step = market.spacing * 60 * (aToB ? -1 : 1);
  const arrays = [now, now + step, now + 2 * step].map(tickArray);
  const infos = await connection.getMultipleAccountsInfo(arrays);
  const remaining = arrays.filter((_, i) => infos[i])
    .map((pubkey) => ({ pubkey, isSigner: false, isWritable: true }));
  const build = (min) => program.methods.swap(bn(amount), bn(min), aToB).accountsPartial({
    ...raydium(admin), ammConfig: new PublicKey(POOL.ammConfig),
    observation: new PublicKey(POOL.observation), memoProgram: MEMO,
  }).remainingAccounts(remaining).instruction();

  const expected = (await preview(admin, await build(1n)))[aToB ? 1 : 0];
  const min = less1(expected);
  if (min === 0n) throw new Error("Сома тым аз");
  return { ixs: [await build(min)], note: `Күтілген ${format(expected)}, минимум ${format(min)}` };
}

export async function openPlan(admin, lowerPercent, upperPercent, state) {
  const { price, root, tick, spacing } = state.market;
  const tickAt = (p) => Math.round(Math.log(p) / Math.log(1.0001) / spacing) * spacing;
  const lower = tickAt(price * (1 - lowerPercent / 100));
  const upper = tickAt(price * (1 + upperPercent / 100));
  if (!(lower <= tick && tick < upper)) throw new Error("Диапазон тым тар, пайызды көбейтіңіз");
  const low = Math.sqrt(tickPrice(lower)), high = Math.sqrt(tickPrice(upper));
  const perA = 1 / root - 1 / high, perB = root - low;
  const liquidity = Math.floor(0.98 * Math.min(Number(state.totalA) / perA, Number(state.totalB) / perB));
  if (!(liquidity > 0)) throw new Error("Екі токен де керек. Алдымен TOKEN_A-ның жартысын айырбастаңыз");
  const nft = Keypair.generate();
  const ix = await program.methods.openPosition(
    lower, upper, bn(BigInt(liquidity)),
    bn(BigInt(Math.ceil(liquidity * perA * 1.01))), bn(BigInt(Math.ceil(liquidity * perB * 1.01)))
  ).accountsPartial(positionAccounts(admin, nft.publicKey, lower, upper, spacing)).instruction();
  return {
    ixs: [ix], signers: [nft],
    note: `Диапазон ${tickPrice(lower).toFixed(4)} – ${tickPrice(upper).toFixed(4)}`,
  };
}

const manage = (admin, { position, market }) => ({
  ...positionAccounts(admin, new PublicKey(position.nft), position.tickLower, position.tickUpper, market.spacing),
  memoProgram: MEMO,
});
export async function collectPlan(admin, state) {
  const ix = await program.methods.collectFees().accountsPartial(manage(admin, state)).instruction();
  const [a, b] = await preview(admin, ix);
  return { ixs: [ix], note: `Комиссия: ${format(a)} TOKEN_A, ${format(b)} TOKEN_B` };
}
export async function closePlan(admin, state) {
  const build = (a, b) => program.methods.closePosition(bn(a), bn(b))
    .accountsPartial(manage(admin, state)).instruction();
  const [a, b] = await preview(admin, await build(0n, 0n));
  return {
    ixs: [await build(less1(a), less1(b))],
    note: `Қайтады: ${format(a)} TOKEN_A, ${format(b)} TOKEN_B`,
  };
}

// ---------- Жіберу ----------
export async function send(wallet, { ixs, signers = [] }, onStatus) {
  const latest = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: wallet.publicKey, ...latest })
    .add(ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ...ixs);
  onStatus("Әмиянда растаңыз…");
  const signed = await wallet.signTransaction(tx);
  if (signers.length) signed.partialSign(...signers);
  onStatus("Желіге жіберілді, күтеміз…");
  const id = await connection.sendRawTransaction(signed.serialize());
  const { value } = await connection.confirmTransaction({ signature: id, ...latest }, "confirmed");
  if (value.err) throw value.err;
  return id;
}

export function explain(error) {
  const logs = (error?.logs || error?.transactionLogs || []).join("\n");
  const text = `${error?.message || ""} ${logs} ${JSON.stringify(error)}`;
  if (error?.code === 4001 || /reject/i.test(error?.message || "")) return "Сіз әмиянда бас тарттыңыз";
  if (/TooLittleOutputReceived|"Custom":6018|0x1782/.test(text)) return "Баға өзгеріп кетті, дүкен минимумнан аз берді. Қайталап көріңіз";
  const own = logs.match(/Error Message: (.+?)\.?$/m);
  if (own) return own[1];
  if (/insufficient (funds|lamports)|no record of a prior credit/i.test(text)) return "Токен немесе SOL жетпейді";
  if (/429/.test(text)) return "Devnet сервері бос емес, бір минуттан кейін қайталаңыз";
  if (/block height exceeded|expired/i.test(text)) return "Уақыты өтіп кетті. Explorer-ден тексеріп, қайталаңыз";
  return error?.message || JSON.stringify(error);
}
