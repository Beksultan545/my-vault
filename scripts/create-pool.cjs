// 11-апта: екі сынақ тиыны, Raydium CLMM пулы және алғашқы позиция.
// Іске қосу: node scripts/create-pool.cjs
// Әр қадам pool.json файлына жазылады. Үзіліп қалса, қайта қоссаңыз жалғастырады.
const fs = require("fs");
const os = require("os");
const path = require("path");
const BN = require("bn.js");
const { default: Decimal } = require("decimal.js");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const {
  createMint, getOrCreateAssociatedTokenAccount, mintTo, TOKEN_PROGRAM_ID,
} = require("@solana/spl-token");
const { Raydium, TxVersion } = require("@raydium-io/raydium-sdk-v2");

const RPC = process.env.RPC || "https://api.devnet.solana.com";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(RPC);
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const FILE = path.join(__dirname, "..", LOCAL ? "pool.local.json" : "pool.json");

const CLMM = new PublicKey("DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH");
const CONFIG = {
  id: new PublicKey("CD4aJtX11cqTCAc83nxSPkkh5JW2yjD6uwHeovjqQ1qu"),
  index: 0, protocolFeeRate: 120000, tradeFeeRate: 2500, tickSpacing: 60,
  fundFeeRate: 40000, description: "",
};
const DECIMALS = 6;
const UNIT = 10 ** DECIMALS;
const SUPPLY = 1_000_000; // әр тиыннан өзімізге шығаратын саны
const PRICE = 1; // 1 TOKEN_A = 1 TOKEN_B
const RANGE = 0.1; // бағадан 10% төмен және 10% жоғары
const POSITION_A = 10_000; // сөреге қоятын TOKEN_A саны

const state = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
const save = (extra) => {
  Object.assign(state, extra);
  fs.writeFileSync(FILE, JSON.stringify(state, null, 2) + "\n");
};
const link = (kind, id) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;

async function main() {
  const walletPath = process.env.WALLET || path.join(os.homedir(), ".config/solana/id.json");
  const owner = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(walletPath, "utf8"))));
  const connection = new Connection(RPC, "confirmed");

  if (!LOCAL && (await connection.getGenesisHash()) !== DEVNET_GENESIS) {
    throw new Error("Бұл devnet емес. Скрипт тек devnet-ке арналған.");
  }
  const before = await connection.getBalance(owner.publicKey);
  console.log(`Әмиян: ${owner.publicKey.toBase58()} (${before / LAMPORTS_PER_SOL} SOL)`);

  // 1. Екі тиын. Raydium мекенжайы кішісін бірінші қояды, сондықтан TOKEN_A — кішісі.
  if (!state.tokenA) {
    const mints = [];
    for (let i = 0; i < 2; i++) {
      mints.push(await createMint(connection, owner, owner.publicKey, null, DECIMALS));
    }
    mints.sort((x, y) => Buffer.compare(x.toBuffer(), y.toBuffer()));
    save({ tokenA: mints[0].toBase58(), tokenB: mints[1].toBase58() });
  }
  for (const name of ["tokenA", "tokenB"]) {
    const mint = new PublicKey(state[name]);
    const account = await getOrCreateAssociatedTokenAccount(connection, owner, mint, owner.publicKey);
    if (!state[`${name}Minted`]) {
      if (account.amount === 0n) {
        await mintTo(connection, owner, mint, account.address, owner, BigInt(SUPPLY) * BigInt(UNIT));
      }
      save({ [`${name}Minted`]: true });
    }
    console.log(`✔ ${name}: ${state[name]}`);
  }

  const raydium = await Raydium.load({
    connection, owner, cluster: "devnet",
    disableFeatureCheck: true, disableLoadToken: true, blockhashCommitment: "finalized",
  });

  // 2. Айырбас дүкені (CLMM пулы)
  if (!state.pool) {
    const token = (address) => ({ address, programId: TOKEN_PROGRAM_ID.toBase58(), decimals: DECIMALS });
    const { execute, extInfo } = await raydium.clmm.createPool({
      programId: CLMM,
      mint1: token(state.tokenA),
      mint2: token(state.tokenB),
      ammConfig: CONFIG,
      initialPrice: new Decimal(PRICE),
      txVersion: TxVersion.V0,
    });
    const id = extInfo.address.id;
    let poolTx = null;
    if (!(await connection.getAccountInfo(new PublicKey(id)))) {
      poolTx = (await execute({ sendAndConfirm: true })).txId;
    }
    save({
      pool: id, poolTx,
      poolVaultA: extInfo.address.vault.A, poolVaultB: extInfo.address.vault.B,
      observation: extInfo.address.observationId, bitmap: extInfo.address.exBitmapAccount,
      ammConfig: CONFIG.id.toBase58(), tickSpacing: CONFIG.tickSpacing,
    });
  }
  console.log(`✔ Пул: ${state.pool}`);

  // 3. Сөреге тауар қоямыз (позиция)
  if (!state.position) {
    const { poolInfo, poolKeys, computePoolInfo } = await raydium.clmm.getPoolInfoFromRpc(state.pool);
    const price = computePoolInfo.currentPrice.toNumber();
    const tickAt = (p) =>
      Math.round(Math.log(p) / Math.log(1.0001) / CONFIG.tickSpacing) * CONFIG.tickSpacing;
    const tickLower = tickAt(price * (1 - RANGE));
    const tickUpper = tickAt(price * (1 + RANGE));
    const root = (tick) => Math.pow(1.0001, tick / 2);
    const liquidity = POSITION_A / (1 / Math.sqrt(price) - 1 / root(tickUpper));
    const needB = liquidity * (Math.sqrt(price) - root(tickLower));

    const { execute, extInfo } = await raydium.clmm.openPositionFromBase({
      poolInfo, poolKeys, tickLower, tickUpper,
      base: "MintA",
      ownerInfo: { useSOLBalance: true },
      baseAmount: new BN(POSITION_A * UNIT),
      otherAmountMax: new BN(Math.ceil(needB * 1.01 * UNIT)), // 1% қор
      nft2022: true,
      txVersion: TxVersion.V0,
      computeBudgetConfig: { units: 600_000, microLamports: 10_000 },
    });
    const { txId } = await execute({ sendAndConfirm: true });
    save({
      position: extInfo.personalPosition.toBase58(), positionNft: extInfo.nftMint.toBase58(), positionTx: txId,
      tickLower, tickUpper, priceAtOpen: price,
      priceLower: Math.pow(1.0001, tickLower), priceUpper: Math.pow(1.0001, tickUpper),
    });
  }
  console.log(`✔ Позиция: ${state.position}`);

  const { computePoolInfo } = await raydium.clmm.getPoolInfoFromRpc(state.pool);
  console.log(`\nҚазіргі баға: 1 TOKEN_A = ${computePoolInfo.currentPrice.toFixed(6)} TOKEN_B`);
  console.log(`Диапазон: ${state.priceLower.toFixed(6)} – ${state.priceUpper.toFixed(6)}`);
  if (!LOCAL) {
    for (const [title, kind, id] of [
      ["TOKEN_A", "address", state.tokenA], ["TOKEN_B", "address", state.tokenB],
      ["Пул", "address", state.pool], ["Позиция", "address", state.position],
      ["Пул ашу", "tx", state.poolTx], ["Позиция ашу", "tx", state.positionTx],
    ]) if (id) console.log(`${title}: ${link(kind, id)}`);
  }
  const after = await connection.getBalance(owner.publicKey);
  console.log(`\nЖұмсалды: ${((before - after) / LAMPORTS_PER_SOL).toFixed(4)} SOL. Бәрі ${path.basename(FILE)} ішінде.`);
}

main().then(() => process.exit(0), (error) => {
  console.error("\nҚАТЕ:", error.message || error);
  if (error.logs) console.error(error.logs.join("\n"));
  process.exit(1);
});
