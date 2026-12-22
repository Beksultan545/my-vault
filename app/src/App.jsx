import { useCallback, useEffect, useRef, useState } from "react";
import {
  UNIT, closePlan, collectPlan, depositIxs, explain, explorer, format, loadState, openPlan,
  parseAmount, programId, send, swapPlan, vaultState, withdrawIxs,
} from "./chain.js";

const WALLETS = [
  { name: "Phantom", get: () => window.phantom?.solana, url: "https://phantom.com" },
  { name: "Solflare", get: () => window.solflare, url: "https://solflare.com" },
];
const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const plain = (raw) => format(raw).replace(/ /g, "");
const percent = (text) => Number(text.replace(",", "."));

// Үлкен сан: бүтін бөлігі ірі, бөлшегі кіші
function Big({ value, unit }) {
  const [whole, part] = format(value).split(".");
  return <p className="big">{whole}{part && <span>.{part}</span>} <small>{unit}</small></p>;
}

function Tabs({ items, value, onChange, label }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {items.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>
      ))}
    </div>
  );
}

function AmountForm({ label, max, unit, button, hint, disabled, onSubmit }) {
  const [text, setText] = useState("");
  const amount = parseAmount(text);
  const tooMuch = amount !== null && amount > max;
  const bad = tooMuch || (text !== "" && amount === null);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (amount !== null && !tooMuch && (await onSubmit(amount))) setText("");
    }}>
      <label className={`amount ${bad ? "wrong" : ""}`}>
        <span>{label}</span>
        <span className="line">
          <input inputMode="decimal" placeholder="0" value={text} onChange={(e) => setText(e.target.value)} />
          <b>{unit}</b>
        </span>
      </label>
      <div className="quick">
        <span>Қолда бар: {format(max)}</span>
        <button type="button" disabled={max === 0n} onClick={() => setText(plain(max / 2n))}>Жартысы</button>
        <button type="button" disabled={max === 0n} onClick={() => setText(plain(max))}>Бәрі</button>
      </div>
      <p className={`hint ${bad ? "bad" : ""}`}>
        {tooMuch ? "Сізде мұнша жоқ" : bad ? "Санды дұрыс жазыңыз, мысалы 10.5" : amount !== null ? hint(amount) : "\u00a0"}
      </p>
      <button className="main" disabled={disabled || amount === null || tooMuch}>{button}</button>
    </form>
  );
}

// Баға сызығы: диапазон қайда, қазіргі баға қайда
function RangeLine({ price, lower, upper, planned }) {
  const from = Math.min(lower, price), to = Math.max(upper, price);
  const pad = (to - from) * 0.18;
  const at = (value) => ((value - from + pad) / (to - from + 2 * pad)) * 100;
  const inside = lower <= price && price < upper;
  return (
    <div className={`range ${planned ? "planned" : ""} ${inside ? "" : "outside"}`}
      role="img" aria-label={`Диапазон ${lower.toFixed(4)} – ${upper.toFixed(4)}, қазіргі баға ${price.toFixed(4)}`}>
      <div className="now" style={{ left: `${at(price)}%` }}><span>{price.toFixed(4)}</span></div>
      <div className="track"><div className="band" style={{ left: `${at(lower)}%`, width: `${at(upper) - at(lower)}%` }} /></div>
      <div className="edge" style={{ left: `${at(lower)}%` }}>{lower.toFixed(4)}</div>
      <div className="edge" style={{ left: `${at(upper)}%` }}>{upper.toFixed(4)}</div>
    </div>
  );
}

function Vault({ state }) {
  const { totalA, totalB, supply, market, isHome, position } = state;
  const a = Number(totalA), b = Number(totalB) / market.price;
  const shareA = a + b > 0 ? (a / (a + b)) * 100 : 100;
  const perShare = supply > 0n ? (totalA * UNIT) / supply : UNIT;
  return (
    <section className="vault">
      <div className="top">
        <h2>{position ? "Позициядан тыс қалғаны" : "Қорапта"}</h2>
        <span className={`badge ${isHome ? "open" : "shut"}`}>{isHome ? "Салу мен алу ашық" : "Токендер нарықта"}</span>
      </div>
      <Big value={totalA} unit="TOKEN_A" />
      <div className="mix" aria-hidden="true"><i style={{ width: `${shareA}%` }} /><i /></div>
      <dl>
        <div><dt><i className="dot a" />TOKEN_A</dt><dd>{format(totalA)}</dd></div>
        <div><dt><i className="dot b" />TOKEN_B</dt><dd>{format(totalB)}</dd></div>
        <div><dt>Барлық үлес</dt><dd>{format(supply)}</dd></div>
        <div><dt>1 үлестің құны</dt><dd>{isHome ? `${format(perShare)} A` : "позиция жабылғанда"}</dd></div>
      </dl>
    </section>
  );
}

function User({ state, owner, busy, run, connect }) {
  const [mode, setMode] = useState("deposit");
  const { user, supply, totalA, isHome } = state;
  const toShares = (amount) => (supply === 0n ? amount : (amount * supply) / totalA);
  const toTokens = (shares) => (supply === 0n ? 0n : (shares * totalA) / supply);

  if (!user) return (
    <section className="card welcome">
      <h2>Бастау үшін әмиян қосыңыз</h2>
      <p>Токен салсаңыз, орнына үлес аласыз. Үлесті қайтарсаңыз, токеніңіз қайтады. Әмиянда Devnet желісі таңдалуы керек.</p>
      <div className="buttons">{WALLETS.map((x) => <button key={x.name} className="main" onClick={() => connect(x)}>{x.name} қосу</button>)}</div>
    </section>
  );

  const part = supply > 0n ? Number((user.shares * 10000n) / supply) / 100 : 0;
  return (
    <div className="split">
      <section className="card">
        <Tabs label="Әрекет" value={mode} onChange={setMode} items={[["deposit", "Салу"], ["withdraw", "Алу"]]} />
        {mode === "deposit" ? (
          <AmountForm key="deposit" label="Қанша саласыз" max={user.tokens} unit="TOKEN_A" button="Салу"
            hint={(x) => (isHome ? `Аласыз: ${format(toShares(x))} үлес` : "Қазір жабық")}
            disabled={busy || !isHome}
            onSubmit={(x) => run("Салу", async () => ({ ixs: await depositIxs(owner, x, user.hasCard) }))} />
        ) : (
          <AmountForm key="withdraw" label="Қанша үлес қайтарасыз" max={user.shares} unit="үлес" button="Алу"
            hint={(x) => (isHome ? `Аласыз: ${format(toTokens(x))} TOKEN_A` : "Қазір жабық")}
            disabled={busy || !isHome}
            onSubmit={(x) => run("Алу", async () => ({ ixs: await withdrawIxs(owner, x) }))} />
        )}
        {!isHome && <p className="note">Токендер Raydium-да жұмыс істеп жүр. Әкімші оларды қайтарғанда салу мен алу ашылады.</p>}
      </section>

      <section className="card mine">
        <h2>Менің үлесім</h2>
        <Big value={isHome ? toTokens(user.shares) : user.shares} unit={isHome ? "TOKEN_A" : "үлес"} />
        <dl>
          <div><dt>Үлес саны</dt><dd>{format(user.shares)}</dd></div>
          <div><dt>Қораптағы бөлігім</dt><dd>{part.toFixed(2)}%</dd></div>
          <div><dt>Әмияндағы TOKEN_A</dt><dd>{format(user.tokens)}</dd></div>
          <div><dt>Әмияндағы SOL</dt><dd>{user.sol.toFixed(4)}</dd></div>
        </dl>
        {user.sol < 0.01 && <p className="note">Комиссия төлеуге devnet SOL керек: <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a></p>}
        {user.tokens === 0n && user.shares === 0n && <p className="note">Сынақ токені жоқ. Әкімші мына команданы іске қоссын:<code>node scripts/faucet.cjs {owner.toBase58()}</code></p>}
      </section>
    </div>
  );
}

function nextStep({ position, totalB }) {
  if (position) return position.inRange
    ? "Позиция комиссия жинап жатыр. Токендерді қайтару үшін оны жабыңыз."
    : "Баға диапазоннан шықты, комиссия тоқтады. Позицияны жауып, жаңасын ашыңыз.";
  if (totalB > 0n) return "Позиция ашыңыз. Немесе TOKEN_B-ны түгел TOKEN_A-ға айырбастаңыз, сонда салу мен алу ашылады.";
  return "Позиция ашу үшін алдымен TOKEN_A-ның жартысын TOKEN_B-ға айырбастаңыз.";
}

function Admin({ state, owner, busy, run }) {
  const [side, setSide] = useState("a");
  const [lower, setLower] = useState("5");
  const [upper, setUpper] = useState("5");
  const { position, market, admin } = state;
  const isAdmin = owner?.toBase58() === admin;
  const off = busy || !isAdmin;
  const aToB = side === "a";
  const rangeOk = percent(lower) > 0 && percent(lower) < 100 && percent(upper) > 0;

  return (
    <>
      <p className="next"><b>{isAdmin ? "Келесі қадам" : "Тек қарау"}</b>
        {isAdmin ? nextStep(state) : `Батырмалар қораптың әкімшісіне ғана ашық: ${short(admin)}`}</p>
      <div className="split">
        <section className="card">
          <h2>Позиция</h2>
          <p className="price">1 TOKEN_A = <b>{market.price.toFixed(6)}</b> TOKEN_B</p>
          {position ? <>
            <RangeLine price={market.price} lower={position.priceLower} upper={position.priceUpper} />
            <p className={`hint ${position.inRange ? "good" : "bad"}`}>{position.inRange ? "Баға диапазонда" : "Баға диапазоннан тыс"}</p>
            <div className="buttons">
              <button className="main" disabled={off} onClick={() => run("Комиссия жинау", () => collectPlan(owner, state))}>Комиссия жинау</button>
              <button disabled={off} onClick={() => run("Позицияны жабу", () => closePlan(owner, state))}>Позицияны жабу</button>
            </div>
          </> : (
            <form onSubmit={(event) => { event.preventDefault(); run("Позиция ашу", () => openPlan(owner, percent(lower), percent(upper), state)); }}>
              {rangeOk && <RangeLine planned price={market.price}
                lower={market.price * (1 - percent(lower) / 100)} upper={market.price * (1 + percent(upper) / 100)} />}
              <div className="pair">
                <label className="amount"><span>Төмен, %</span><input inputMode="decimal" value={lower} onChange={(e) => setLower(e.target.value)} /></label>
                <label className="amount"><span>Жоғары, %</span><input inputMode="decimal" value={upper} onChange={(e) => setUpper(e.target.value)} /></label>
              </div>
              <p className={`hint ${rangeOk ? "" : "bad"}`}>{rangeOk ? "Шекаралар пулдың тик қадамына сәйкестендіріледі" : "Пайызды дұрыс жазыңыз, мысалы 5"}</p>
              <button className="main" disabled={off || !rangeOk}>Позиция ашу</button>
            </form>
          )}
        </section>

        <section className="card">
          <h2>Айырбас</h2>
          <Tabs label="Бағыт" value={side} onChange={setSide} items={[["a", "A → B"], ["b", "B → A"]]} />
          <AmountForm key={side} label="Қораптан беріледі" button="Айырбастау"
            max={aToB ? state.totalA : state.totalB} unit={aToB ? "TOKEN_A" : "TOKEN_B"}
            hint={() => "Минимум: күтілгеннен 1% төмен"} disabled={off}
            onSubmit={(amount) => run("Айырбас", () => swapPlan(owner, amount, aToB, market))} />
        </section>
      </div>
    </>
  );
}

export default function App() {
  const [state, setState] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState("user");
  const latest = useRef(0);
  const owner = wallet?.publicKey;
  const address = owner?.toBase58();

  const refresh = useCallback(async () => {
    const id = ++latest.current;
    const fresh = await loadState(owner);
    if (id === latest.current) setState(fresh); // ескі жауап жаңасын баспасын
  }, [address]);

  useEffect(() => {
    refresh().catch((error) => setStatus({ kind: "bad", text: explain(error) }));
  }, [refresh]);

  // Әмиянда аккаунт ауысса, сайт та ауысады
  useEffect(() => {
    if (!wallet) return;
    const changed = (key) => (key ? setWallet({ ...wallet, publicKey: key }) : setWallet(null));
    wallet.source.on?.("accountChanged", changed);
    return () => wallet.source.off?.("accountChanged", changed);
  }, [wallet]);

  async function connect(option) {
    const source = option.get();
    if (!source) return setStatus({ kind: "bad", text: `${option.name} орнатылмаған.`, link: option.url, linkText: "Орнату" });
    try {
      await source.connect();
      setWallet({ source, publicKey: source.publicKey, signTransaction: (tx) => source.signTransaction(tx) });
      setStatus(null);
    } catch (error) {
      setStatus({ kind: "bad", text: explain(error) });
    }
  }
  async function disconnect() {
    await wallet.source.disconnect?.();
    setWallet(null);
  }

  async function run(title, makePlan) {
    setBusy(true);
    try {
      setStatus({ kind: "wait", text: `${title}: дайындалып жатыр…` });
      const plan = await makePlan();
      const note = plan.note ? ` ${plan.note}.` : "";
      const id = await send(wallet, plan, (text) => setStatus({ kind: "wait", text: `${title}: ${text}${note}` }));
      setStatus({ kind: "good", text: `${title}: дайын!${note}`, link: explorer("tx", id), linkText: "Explorer-ден көру" });
      refresh().catch(() => {});
      return true;
    } catch (error) {
      console.error(error);
      setStatus({ kind: "bad", text: `${title}: ${explain(error)}` });
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header>
        <div className="inner">
          <h1><svg viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="7" /><circle cx="16" cy="16" r="7" /><path d="M16 9v5M16 18v5M9 16h5M18 16h5" /></svg>Liquidity Vault</h1>
          <span className="net">Devnet</span>
          {wallet
            ? <button className="who" onClick={disconnect} title="Әмиянды ажырату">{short(address)}<span>Ажырату</span></button>
            : <button className="who" onClick={() => connect(WALLETS.find((x) => x.get()) || WALLETS[0])}>Әмиян қосу</button>}
        </div>
      </header>

      <main>
        <Tabs label="Бет" value={page} onChange={setPage} items={[["user", "Пайдаланушы"], ["admin", "Әкімші"]]} />
        {!state ? <p className="note">{status?.kind === "bad" ? "Деректер жүктелмеді. Бетті жаңартып көріңіз." : "Жүктеліп жатыр…"}</p> : <>
          <Vault state={state} />
          {page === "admin"
            ? <Admin state={state} owner={owner} busy={busy} run={run} />
            : <User state={state} owner={owner} busy={busy} run={run} connect={connect} />}
        </>}
        <footer>
          <a href={explorer("address", programId.toBase58())} target="_blank" rel="noreferrer">Бағдарлама</a>
          <a href={explorer("address", vaultState.toBase58())} target="_blank" rel="noreferrer">Қорап</a>
          <span>Оқу жобасы, нақты ақша қолданылмайды</span>
        </footer>
      </main>

      {status && (
        <div className={`status ${status.kind}`} role="status">
          <i aria-hidden="true" />
          <p>{status.text} {status.link && <a href={status.link} target="_blank" rel="noreferrer">{status.linkText}</a>}</p>
          {status.kind !== "wait" && <button onClick={() => setStatus(null)} aria-label="Жабу">×</button>}
        </div>
      )}
    </>
  );
}
