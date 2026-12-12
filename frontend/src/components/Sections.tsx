import { useEffect, useRef, useState } from "react";
import { listAmounts, unitOf } from "../lib/assets";
import type { AccountLoad } from "../useAccount";
import { DEPLOYMENT, REPO_URL, addressUrl, txLabel, txUrl } from "../lib/deployment";
import { ada, ago, short } from "../lib/format";
import { remaining } from "../lib/writState";
import { useCountUp, useReducedMotion, useScrollProgress, useSeen } from "../lib/motion";
import { Seal } from "./Seal";

/* ------------------------------------------------------------------ Clauses */

const CLAUSES = [
  {
    text: "This writ lets the key",
    note: "Only a signature from this one key can use the grant. Your own keys stay with you.",
    check: "The key signed the transaction.",
  },
  {
    text: "spend up to 20 ADA every 30 days,",
    note: "Limits work per period and for any token, not just ADA. What was spent is stored on-chain, in the wallet's own datum.",
    check: "This spend plus the period's total stays under every limit.",
  },
  {
    text: "only to these addresses,",
    note: "Every output must go back to the wallet, to the listed recipients, or to the Writ fee. Nothing else, not even change to the person submitting.",
    check: "Each output's address is on the list.",
  },
  {
    text: "until a date you pick,",
    note: "After that date the grant can't be used. Nobody has to remember to cancel it.",
    check: "The transaction can't be valid past the expiry.",
  },
  {
    text: "unless you freeze or revoke it.",
    note: "One owner transaction freezes every grant at once, or removes a single one.",
    check: "The account isn't frozen, and the grant still exists.",
  },
  {
    text: "Each pull pays Writ a 1 ADA fee.",
    note: "The fee is part of the script, so it's paid on every pull, by every integration.",
    check: "The fee output is in the transaction.",
  },
];

/** Each clause's words, and where each clause ends in the run of all words. */
const WORDS = CLAUSES.map((c) => c.text.split(" "));
const CLAUSE_END = WORDS.reduce<number[]>((acc, w) => [...acc, (acc.at(-1) ?? 0) + w.length], []);
const TOTAL_WORDS = CLAUSE_END.at(-1)!;

export function Clauses() {
  const reduce = useReducedMotion();
  const scrub = !reduce;
  const sectionRef = useRef<HTMLElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const nibRef = useRef<HTMLSpanElement>(null);
  // How many words are written. Without motion, all of them.
  const [inked, setInked] = useState(TOTAL_WORDS);
  const [picked, setPicked] = useState(1);

  useScrollProgress(
    sectionRef,
    "pin",
    (p) => {
      // The first 8% of the scroll is a pause before the pen starts, the last
      // 12% holds the finished, sealed sentence.
      const k = Math.min(1, Math.max(0, (p - 0.08) / 0.8));
      setInked(Math.round(k * TOTAL_WORDS));
    },
    scrub,
  );

  const written = scrub ? inked : TOTAL_WORDS;
  const writing = CLAUSE_END.findIndex((end) => written < end);
  const active = scrub ? (writing === -1 ? CLAUSES.length - 1 : writing) : picked;
  const done = (i: number) => written >= CLAUSE_END[i]!;
  const sealed = scrub && written >= TOTAL_WORDS;

  // The nib sits at the end of the last written word.
  useEffect(() => {
    const nib = nibRef.current;
    const box = textRef.current;
    if (!scrub || !nib || !box) return;
    const word = box.querySelector<HTMLElement>(`[data-w="${Math.max(0, written - 1)}"]`);
    if (!word) return;
    const b = box.getBoundingClientRect();
    const r = word.getBoundingClientRect();
    const x = written === 0 ? r.left - b.left : r.right - b.left;
    nib.style.transform = `translate(${x}px, ${r.bottom - b.top}px)`;
    nib.dataset.idle = String(written >= TOTAL_WORDS);
  }, [written, scrub]);

  // Clicking a clause scrolls to the point where it has just been written.
  const goTo = (i: number) => {
    const el = sectionRef.current;
    if (!scrub || !el) return setPicked(i);
    const top = el.getBoundingClientRect().top + window.scrollY;
    const span = el.offsetHeight - window.innerHeight;
    const k = 0.08 + 0.8 * (CLAUSE_END[i]! / TOTAL_WORDS);
    window.scrollTo({ top: top + span * k, behavior: "smooth" });
  };

  let w = 0;
  return (
    <section className={`clauses ${scrub ? "is-scrub" : ""}`} id="how" ref={sectionRef}>
      <div className="clauses-pin">
        <div className="wrap">
          <h2 className="section-title">Every grant is one sentence, and every part of it is a rule.</h2>
          <p className="section-lede">
            The Writ validator checks each part before a single lovelace moves. If any part fails, the
            transaction is rejected by the chain, not by an app.
          </p>
          <div className="clauses-grid">
            <div className="clauses-sheet">
              <p className="clauses-text" ref={textRef}>
                {CLAUSES.map((c, i) => (
                  <span
                    key={i}
                    role="button"
                    tabIndex={0}
                    className={`clause ${active === i ? "is-active" : ""}`}
                    onMouseEnter={() => !scrub && setPicked(i)}
                    onFocus={() => !scrub && setPicked(i)}
                    onClick={() => goTo(i)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), goTo(i))}
                    aria-describedby={`note-${i}`}
                  >
                    {WORDS[i]!.map((word, j) => {
                      const n = w++;
                      return (
                        <span key={j} data-w={n} className={n < written ? "w is-inked" : "w"}>
                          {word}
                          {j < WORDS[i]!.length - 1 ? " " : ""}
                        </span>
                      );
                    })}
                    <sup className={done(i) ? "is-inked" : ""}>{i + 1}</sup>{" "}
                  </span>
                ))}
                {scrub && (
                  <span className="nib" ref={nibRef} aria-hidden>
                    <svg viewBox="0 0 24 48">
                      <path d="M12 47 L4 22 Q3 12 12 1 Q21 12 20 22 Z" />
                      <path d="M12 47 L12 24" className="nib-slit" />
                      <circle cx="12" cy="22" r="2.2" className="nib-hole" />
                    </svg>
                  </span>
                )}
              </p>
              {scrub && (
                <div className={`clauses-seal ${sealed ? "is-sealed" : ""}`} aria-hidden={!sealed}>
                  <Seal hash={DEPLOYMENT.writHash} />
                  <span>Every rule checked. The chain accepts it.</span>
                </div>
              )}
            </div>
            <ol className="notes">
              {CLAUSES.map((c, i) => (
                <li
                  key={i}
                  id={`note-${i}`}
                  className={`${active === i ? "is-active" : ""} ${scrub && done(i) ? "is-done" : ""}`}
                >
                  <span className="note-n">{i + 1}</span>
                  <p>{c.note}</p>
                  <p className="note-check">
                    <span className="tick" aria-hidden>
                      <svg viewBox="0 0 16 16">
                        <path d="M3 8.5 L6.5 12 L13 4.5" />
                      </svg>
                    </span>
                    On-chain check: {c.check}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- Lifecycle */

const STEPS = [
  {
    title: "Create the account",
    body: "A contracts-library Smart Wallet with Writ installed as a spending rule. It holds your funds like any wallet.",
    tx: "d6ac1346da67f0a2d1b701abc297e86ee12fe6118cec921807d3547cdf64b24b",
  },
  {
    title: "Write a grant",
    body: "You sign once: who, how much, how often, to whom, until when.",
    tx: "11bed4067c9e2ea2696068fe1830de63c0433fac938a64d57580d82366fb7908",
  },
  {
    title: "They pull",
    body: "The grantee's key signs alone, whenever it needs to. You don't have to be online.",
    tx: "d9be2509dd80fa4a0728fe2ca2403fed50c486a932fb2257172d58a95036f49b",
  },
  {
    title: "Freeze or revoke",
    body: "Stop one grant, or all of them, in a single transaction. Checked on a local chain in every test run.",
    tx: null,
  },
];

export function Lifecycle() {
  const reduce = useReducedMotion();
  const sectionRef = useRef<HTMLElement>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  // An ink line runs along the top of the steps as the section scrolls in;
  // each step's number is stamped as the line reaches it.
  useScrollProgress(
    sectionRef,
    "through",
    (p) => {
      const el = stepsRef.current;
      if (!el) return;
      el.style.setProperty("--p", p.toFixed(4));
      el.dataset.reached = String(Math.floor(p * STEPS.length + 0.25));
    },
    !reduce,
  );
  return (
    <section className={`lifecycle ${reduce ? "" : "is-drawn"}`} ref={sectionRef}>
      <div className="wrap">
        <h2 className="section-title">From signing to spending, in four transactions.</h2>
        <ol className="steps" ref={stepsRef} data-reached="0">
          {STEPS.map((s, i) => (
            <li key={s.title} data-i={i}>
              <span className="step-n">{i + 1}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
              {s.tx ? (
                <a className="chip" href={txUrl(s.tx)} target="_blank" rel="noreferrer" aria-label={`Transaction ${s.tx} on Cardanoscan`}>
                  Preprod tx <span className="hash">{s.tx.slice(0, 8)}</span>
                </a>
              ) : (
                <span className="chip is-pending">Tested on devnet</span>
              )}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- Live */

function Row({ label, value, count }: { label: string; value: React.ReactNode; count: boolean }) {
  const text = typeof value === "string" || typeof value === "number" ? String(value) : null;
  const shown = useCountUp(text ?? "", count && text !== null);
  return (
    <div className="row">
      <dt>{label}</dt>
      <span className="leader" aria-hidden />
      <dd>{text !== null ? shown : value}</dd>
    </div>
  );
}

export function Live({ load, onRefresh }: { load: AccountLoad; onRefresh: () => void }) {
  const d = load.data;
  const g = d?.state?.grants.reduce<NonNullable<typeof d.state>["grants"][number]["grant"] | undefined>(
    (best, x) => (!best || x.grant.limits.length > best.limits.length ? x.grant : best),
    undefined,
  );
  const lefts = g ? remaining(g, Date.now()) : [];
  const rows = (g?.limits ?? []).map((l, i) => ({ unit: unitOf(l), limit: l.amount, left: lefts[i] ?? 0n }));
  const amounts = (pick: (r: (typeof rows)[number]) => bigint) => listAmounts(rows.map((r) => ({ unit: r.unit, qty: pick(r) })));
  const dash = "–";
  const readAt = d ? new Date(d.readAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;

  const reduce = useReducedMotion();
  const sectionRef = useRef<HTMLElement>(null);
  const seen = useSeen(sectionRef, 0.3);
  // The real numbers count up once the ledger is on screen and read.
  const count = seen && !reduce && Boolean(d);

  return (
    <section className={`live ${seen ? "is-seen" : ""}`} id="live" ref={sectionRef}>
      <div className="wrap">
        <div className="live-head">
          <h2 className="section-title">The demo account, read straight from preprod.</h2>
          <p className="live-status" role="status">
            <span className={`dot ${load.status}`} aria-hidden />
            {load.status === "loading" && "Reading from Koios…"}
            {load.status === "ok" && `Read from Koios at ${readAt}.`}
            {load.status === "error" && "Koios didn't answer. "}
            <button className="pill-button" onClick={onRefresh} disabled={load.status === "loading"}>
              Read again
            </button>
          </p>
        </div>

        <div className="live-grid">
          <dl className="ledger">
            <Row label="In the wallet" value={d ? listAmounts([{ unit: "lovelace", qty: d.balance }, ...(d.tokens ?? [])]) : dash} count={count} />
            <Row label="Grants" value={d?.state ? d.state.grants.length : dash} count={count} />
            <Row label={`Allowed every ${g ? Math.round(g.period / 86_400_000) : 30} days`} value={g ? amounts((r) => r.limit) : dash} count={count} />
            <Row label="Spent this period" value={g ? amounts((r) => r.limit - r.left) : dash} count={count} />
            <Row label="Left this period" value={g ? amounts((r) => r.left) : dash} count={count} />
            <Row label="Account" value={d?.state ? (d.state.frozen ? "Frozen" : "Open") : dash} count={count} />
            <Row label="Fee per pull" value={`${DEPLOYMENT.actionFeeAda} ADA`} count={count} />
          </dl>

          <div className="txs">
            <h3>Transactions</h3>
            <ul>
              {(d?.txs ?? []).map((t, i) => (
                <li key={t.hash} style={{ "--i": i } as React.CSSProperties}>
                  <a href={txUrl(t.hash)} target="_blank" rel="noreferrer">
                    <span className="tx-label">{txLabel(t.hash)}</span>
                    <span className="tx-meta">
                      <span className="hash">{t.hash.slice(0, 8)}</span> {ago(t.time)}
                    </span>
                  </a>
                </li>
              ))}
              {!d && <li className="is-muted">{load.status === "error" ? "Nothing to show yet." : "Loading…"}</li>}
            </ul>
            <a className="chip on-dark txs-more" href={addressUrl(DEPLOYMENT.walletAddress)} target="_blank" rel="noreferrer">
              Open the wallet on Cardanoscan
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- Uses */

const USES = [
  {
    who: "Subscriptions",
    writ: "A streaming service may take 6 ADA every 30 days, only to its own address, until you cancel.",
  },
  {
    who: "Payroll",
    writ: "Your accountant's key may pay up to 2,000 USDM a month, only to the four contractors on the list.",
  },
  {
    who: "Team budgets",
    writ: "A teammate may spend 300 ADA a month on infrastructure, only to three vendors, until the quarter ends.",
  },
  {
    who: "AI agents",
    writ: "An agent may spend 25 ADA a week on API credits, only to two providers, and you can freeze it from your phone.",
  },
];

export function Uses() {
  return (
    <section className="uses">
      <div className="wrap">
        <h2 className="section-title">Same sentence, different jobs.</h2>
        <ul className="uses-list">
          {USES.map((u) => (
            <li key={u.who}>
              <h3>{u.who}</h3>
              <p>{u.writ}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- Developers */

const SNIPPET = `import { WritAccount, LOVELACE } from "writ-off-chain";

const DAY = 86_400_000;
const account = new WritAccount({ provider, wallet, deployment });

// The owner signs once.
await account.grant(merchantKey, {
  recipients: [merchantAddress],
  limits: [{ ...LOVELACE, amount: 20_000_000n }],
  period: 30 * DAY,
  validUntil: Date.now() + 365 * DAY,
});

// Later, signed by the merchant's key alone.
await account.pull(merchantKey, merchantAddress, [
  { unit: "lovelace", quantity: "8000000" },
]);`;

function Copy({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  const t = useRef<number>();
  useEffect(() => () => window.clearTimeout(t.current), []);
  return (
    <button
      className="copy"
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          t.current = window.setTimeout(() => setDone(false), 1400);
        });
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

const IDS: Array<[string, string]> = [
  ["Writ script hash", DEPLOYMENT.writHash],
  ["Writ stake address", DEPLOYMENT.writStakeAddress],
  ["Wallet policy", DEPLOYMENT.walletPolicy],
  ["Wallet address", DEPLOYMENT.walletAddress],
  ["Settings policy", DEPLOYMENT.settingsPolicy],
];

export function Developers() {
  return (
    <section className="dev" id="developers">
      <div className="wrap">
        <h2 className="section-title">Two calls to add allowances to your app.</h2>
        <p className="section-lede">
          The TypeScript SDK builds every transaction from contracts-library parts. The same rules
          run in Aiken on-chain and in the SDK, so you know a pull will pass before you sign it.
        </p>
        <div className="dev-grid">
          <pre className="code" aria-label="SDK example">
            <code>{SNIPPET}</code>
          </pre>
          <div>
            <dl className="ids">
              {IDS.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <span className="hash">{value}</span>
                    <Copy value={value} />
                  </dd>
                </div>
              ))}
            </dl>
            <ul className="dev-links">
              <li>
                <a className="chip on-dark" href={`${REPO_URL}/blob/main/spec/writ.md`} target="_blank" rel="noreferrer">
                  Read the spec
                </a>
              </li>
              <li>
                <a className="chip on-dark" href={REPO_URL} target="_blank" rel="noreferrer">
                  Browse the code
                </a>
              </li>
              <li>
                <a className="chip on-dark" href={`${REPO_URL}/blob/main/docs/findings.md`} target="_blank" rel="noreferrer">
                  What we found in the libraries
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
