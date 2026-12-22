import { useCallback, useEffect, useRef, useState } from "react";
import {
  closePlan, collectPlan, depositIxs, explain, explorer, format, loadState, openPlan,
  parseAmount, programId, send, swapPlan, vaultState, withdrawIxs,
} from "./chain.js";

const WALLETS = [
  { name: "Phantom", get: () => window.phantom?.solana, url: "https://phantom.com" },
  { name: "Solflare", get: () => window.solflare, url: "https://solflare.com" },
];
const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;

function AmountForm({ label, max, unit, button, hint, disabled, onSubmit }) {
  const [text, setText] = useState("");
  const amount = parseAmount(text);
  const tooMuch = amount !== null && amount > max;
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (amount !== null && !tooMuch && (await onSubmit(amount))) setText("");
    }}>
      <label>
        <span className="row"><span>{label}</span>
          <button type="button" className="link" onClick={() => setText(format(max).replace(/ /g, ""))}>
            Бәрі: {format(max)}
          </button>
        </span>
        <span className="field">
          <input inputMode="decimal" placeholder="0" value={text} onChange={(e) => setText(e.target.value)} />
          <span>{unit}</span>
        </span>
      </label>
      <p className="hint">{tooMuch ? "Сізде мұнша жоқ" : text && amount === null ? "Санды дұрыс жазыңыз, мысалы 10.5" : amount !== null ? hint(amount) : "\u00a0"}</p>
      <button disabled={disabled || amount === null || tooMuch}>{button}</button>
    </form>
  );
}

function Admin({ state, wallet, busy, run }) {
  const [aToB, setAToB] = useState(true);
  const [lower, setLower] = useState("5");
  const [upper, setUpper] = useState("5");
  const isAdmin = wallet?.publicKey.toBase58() === state.admin;
  const off = busy || !isAdmin;
  const me = wallet?.publicKey;
  const percent = (text) => Number(text.replace(",", "."));
  const rangeOk = percent(lower) > 0 && percent(lower) < 100 && percent(upper) > 0;
  const { position, market } = state;

  return (
    <>
      {!isAdmin && <p className="note">Бұл бет тек әкімшіге арналған ({short(state.admin)}). Сіз қарай аласыз, бірақ батырмалар жұмыс істемейді.</p>}
      <section className="card">
        <h2>Нарық</h2>
        <dl>
          <div><dt>1 TOKEN_A бағасы</dt><dd>{market.price.toFixed(6)} TOKEN_B</dd></div>
          <div><dt>Позиция</dt><dd>{position
            ? `${position.priceLower.toFixed(4)} – ${position.priceUpper.toFixed(4)}`
            : "жоқ"}</dd></div>
          {position && <div><dt>Күйі</dt><dd className={position.inRange ? "good" : "bad"}>
            {position.inRange ? "Диапазонда, комиссия жинап жатыр" : "Диапазоннан тыс, ребаланс керек"}</dd></div>}
        </dl>
      </section>

      <div className="grid">
        <section className="card">
          <h2>Айырбас</h2>
          <div className="tabs small">
            <button className={aToB ? "on" : ""} onClick={() => setAToB(true)}>A → B</button>
            <button className={aToB ? "" : "on"} onClick={() => setAToB(false)}>B → A</button>
          </div>
          <AmountForm
            key={String(aToB)} label="Қораптан беріледі" button="Айырбастау"
            max={aToB ? state.totalA : state.totalB} unit={aToB ? "TOKEN_A" : "TOKEN_B"}
            hint={() => "Минимум автоматты: күтілгеннен 1% төмен"} disabled={off}
            onSubmit={(amount) => run("Айырбас", () => swapPlan(me, amount, aToB, market))}
          />
        </section>

        <section className="card">
          <h2>Позиция</h2>
          {position ? (
            <div className="stack">
              <button disabled={off} onClick={() => run("Комиссия жинау", () => collectPlan(me, state))}>Комиссия жинау</button>
              <button className="second" disabled={off} onClick={() => run("Позицияны жабу", () => closePlan(me, state))}>Позицияны жабу</button>
            </div>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); run("Позиция ашу", () => openPlan(me, percent(lower), percent(upper), state)); }}>
              <div className="pair">
                <label>Төмен, %<span className="field"><input inputMode="decimal" value={lower} onChange={(e) => setLower(e.target.value)} /></span></label>
                <label>Жоғары, %<span className="field"><input inputMode="decimal" value={upper} onChange={(e) => setUpper(e.target.value)} /></span></label>
              </div>
              <p className="hint">Қазіргі бағадан екі жаққа. Қораптағы екі токен де қолданылады.</p>
              <button disabled={off || !rangeOk}>Позиция ашу</button>
            </form>
          )}
        </section>
      </div>
      <p className="hint">Пайдаланушылар токенін ала алуы үшін: позицияны жабыңыз, содан кейін TOKEN_B-ны түгел TOKEN_A-ға айырбастаңыз.</p>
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

  const user = state?.user;
  const toShares = (amount) => (state.supply === 0n ? amount : (amount * state.supply) / state.totalA);
  const toTokens = (shares) => (state.supply === 0n ? 0n : (shares * state.totalA) / state.supply);

  return (
    <main>
      <header>
        <div><h1>Liquidity Vault</h1><p>Solana Devnet · оқу жобасы</p></div>
        {wallet
          ? <button className="second" onClick={disconnect}>{short(address)} · Ажырату</button>
          : <div className="buttons">{WALLETS.map((x) => <button key={x.name} onClick={() => connect(x)}>{x.name}</button>)}</div>}
      </header>

      <nav className="tabs">
        <button className={page === "user" ? "on" : ""} onClick={() => setPage("user")}>Пайдаланушы</button>
        <button className={page === "admin" ? "on" : ""} onClick={() => setPage("admin")}>Әкімші</button>
      </nav>

      {status && (
        <p className={`status ${status.kind}`} role="status">
          {status.text} {status.link && <a href={status.link} target="_blank" rel="noreferrer">{status.linkText}</a>}
        </p>
      )}

      {!state ? <p className="note">Жүктеліп жатыр…</p> : <>
        <section className="card">
          <h2>Қорапта</h2>
          <dl>
            <div><dt>TOKEN_A</dt><dd>{format(state.totalA)}</dd></div>
            <div><dt>TOKEN_B</dt><dd>{format(state.totalB)}</dd></div>
            <div><dt>Барлық үлес</dt><dd>{format(state.supply)}</dd></div>
          </dl>
          {!state.isHome && <p className="note">Токендер қазір Raydium-да жұмыс істеп жүр. Әкімші оларды қайтарғанша салу мен алу жабық.</p>}
        </section>

        {page === "admin" ? <Admin state={state} wallet={wallet} busy={busy} run={run} /> : !user ? (
          <p className="note">Токен салу немесе алу үшін жоғарыдан әмияныңызды қосыңыз. Әмиянда Devnet желісі таңдалуы керек.</p>
        ) : <>
          <section className="card">
            <h2>Менде</h2>
            <dl>
              <div><dt>TOKEN_A</dt><dd>{format(user.tokens)}</dd></div>
              <div><dt>Менің үлесім</dt><dd>{format(user.shares)}</dd></div>
              <div><dt>{state.isHome ? "Үлесімнің құны" : "SOL"}</dt>
                <dd>{state.isHome ? `${format(toTokens(user.shares))} TOKEN_A` : user.sol.toFixed(4)}</dd></div>
            </dl>
            {user.sol < 0.01 && <p className="note">SOL аз. Комиссия төлеу үшін devnet SOL керек: <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a></p>}
            {user.tokens === 0n && user.shares === 0n && <p className="note">Сынақ токені жоқ. Әкімші мына команданы іске қоссын:<code>node scripts/faucet.cjs {address}</code></p>}
          </section>
          <div className="grid">
            <section className="card">
              <h2>Салу</h2>
              <AmountForm label="Қанша саласыз" max={user.tokens} unit="TOKEN_A" button="Салу"
                hint={(x) => (state.isHome ? `Аласыз: ${format(toShares(x))} үлес` : "Қазір жабық")}
                disabled={busy || !state.isHome}
                onSubmit={(x) => run("Салу", async () => ({ ixs: await depositIxs(owner, x, user.hasCard) }))} />
            </section>
            <section className="card">
              <h2>Алу</h2>
              <AmountForm label="Қанша үлес қайтарасыз" max={user.shares} unit="үлес" button="Алу"
                hint={(x) => (state.isHome ? `Аласыз: ${format(toTokens(x))} TOKEN_A` : "Қазір жабық")}
                disabled={busy || !state.isHome}
                onSubmit={(x) => run("Алу", async () => ({ ixs: await withdrawIxs(owner, x) }))} />
            </section>
          </div>
        </>}
      </>}

      <footer>
        <a href={explorer("address", programId.toBase58())} target="_blank" rel="noreferrer">Бағдарлама</a>
        <a href={explorer("address", vaultState.toBase58())} target="_blank" rel="noreferrer">Қорап</a>
        <span>Нақты ақша қолданылмайды</span>
      </footer>
    </main>
  );
}
