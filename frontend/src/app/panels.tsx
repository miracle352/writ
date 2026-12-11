import { useState } from "react";
import { deserializeAddress } from "@meshsdk/core";
import { type AccountView, type Grant, TEST_DOLLAR_UNIT, type WritAccount } from "writ-off-chain";
import { ada, date, days, parseAda, short } from "../lib/format";
import { fmt, listAmounts, parse, ticker, unitOf } from "../lib/assets";
import { remaining } from "../lib/writState";
import type { ConnectedWallet } from "./wallet";

const DAY = 86_400_000;

/** "30 days", "1 day", "5 minutes" */
function periodText(ms: number): string {
  if (ms >= DAY) {
    const d = days(ms);
    return d === 1 ? "day" : `${d} days`;
  }
  const m = Math.round(ms / 60_000);
  return m === 1 ? "minute" : `${m} minutes`;
}

/** A 56-hex key hash, or the payment key of an address. */
export function keyFrom(text: string): string {
  const t = text.trim();
  if (/^[0-9a-f]{56}$/i.test(t)) return t.toLowerCase();
  let key: string | undefined;
  try {
    key = deserializeAddress(t).pubKeyHash;
  } catch {
    throw new Error("Enter a preprod address (addr_test1…) or a 56-character key hash.");
  }
  if (!key) throw new Error("That address is controlled by a script, not a key, so it can't hold a grant.");
  return key;
}

function checkAddress(a: string): string {
  const t = a.trim();
  if (!t.startsWith("addr_test1")) throw new Error(`“${short(t, 12, 4)}” isn't a preprod address (addr_test1…).`);
  try {
    deserializeAddress(t);
  } catch {
    throw new Error(`“${short(t, 12, 4)}” isn't a valid address.`);
  }
  return t;
}

/* -------------------------------------------------------------- Grant card */

export function GrantCard({
  n,
  frozen,
  keyHash,
  grant,
  isYou,
  canRevoke,
  busy,
  onRevoke,
  onPull,
}: {
  n: number;
  frozen: boolean;
  keyHash: string;
  grant: Grant;
  isYou: boolean;
  canRevoke: boolean;
  busy: boolean;
  onRevoke: () => void;
  onPull: (to: string, amount: { unit: string; quantity: string }[], label: string) => void;
}) {
  const now = Date.now();
  const lefts = remaining(grant as never, now);
  const rows = grant.limits.map((l, i) => {
    const unit = unitOf(l);
    const left = lefts[i] ?? 0n;
    const spent = l.amount - left;
    return { unit, limit: l.amount, left, spent, pct: l.amount > 0n ? Number((spent * 1000n) / l.amount) / 10 : 0 };
  });
  const expired = now >= grant.validUntil;
  const resets = grant.periodEnd > now ? date(grant.periodEnd) : null;
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState(rows[0]?.unit ?? "lovelace");
  const [to, setTo] = useState(grant.recipients[0] ?? "");
  const [error, setError] = useState("");
  const anySpent = rows.some((r) => r.spent > 0n);

  return (
    <article className={`grant ${isYou ? "is-you" : ""}`}>
      <header className="grant-head">
        <span className="grant-no">Grant no. {n}</span>
        <span className="grant-head-right">
          {isYou && <span className="tag">your key</span>}
          <span className={`status-chip small ${expired ? "is-wait" : frozen ? "is-frozen" : "is-open"}`}>
            {expired ? "Expired" : frozen ? "Frozen" : "Active"}
          </span>
        </span>
      </header>
      <p className="grant-sentence">
        The key <span className="fill hash-fill">{short(keyHash, 8, 6)}</span> may spend up to{" "}
        <span className="fill">{listAmounts(rows.map((r) => ({ qty: r.limit, unit: r.unit })))}</span> every{" "}
        <span className="fill">{periodText(grant.period)}</span>, only to{" "}
        <span className="fill hash-fill">
          {grant.recipients.length === 1 ? short(grant.recipients[0], 12, 6) : `${grant.recipients.length} addresses`}
        </span>
        , until <span className="fill">{date(grant.validUntil)}</span>.
      </p>
      {rows.map((r) => (
        <div key={r.unit} className="meter-row">
          {rows.length > 1 && <span className="meter-label">{ticker(r.unit)}</span>}
          <div
            className="meter"
            role="img"
            aria-label={`${fmt(r.spent, r.unit)} of ${fmt(r.limit, r.unit)} ${ticker(r.unit)} spent`}
          >
            <div className="meter-fill" style={{ width: `${r.pct}%` }} />
          </div>
        </div>
      ))}
      <p className="grant-status">
        {expired ? (
          "This grant has expired."
        ) : (
          <>
            <strong>{listAmounts(rows.map((r) => ({ qty: r.left, unit: r.unit })))} left</strong> this period
            {anySpent && <>, {listAmounts(rows.filter((r) => r.spent > 0n).map((r) => ({ qty: r.spent, unit: r.unit })))} spent</>}
            {resets && <>. Resets {resets}</>}.
          </>
        )}
      </p>

      {(isYou || canRevoke) && (
        <div className="grant-actions">
          {isYou && !expired && (
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                setError("");
                try {
                  const row = rows.find((r) => r.unit === unit)!;
                  const v = parse(amount, unit);
                  if (v > row.left) throw new Error(`Only ${fmt(row.left, unit)} ${ticker(unit)} is left this period.`);
                  onPull(to, [{ unit, quantity: v.toString() }], `Pull ${fmt(v, unit)} ${ticker(unit)}`);
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              <label>
                <span>Pull</span>
                <span className="suffix-field">
                  <input className="field num" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  {rows.length > 1 ? (
                    <select className="suffix-select" aria-label="Asset" value={unit} onChange={(e) => setUnit(e.target.value)}>
                      {rows.map((r) => (
                        <option key={r.unit} value={r.unit}>
                          {ticker(r.unit)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span aria-hidden="true">{ticker(unit)}</span>
                  )}
                </span>
              </label>
              {grant.recipients.length > 1 && (
                <label>
                  <span>to</span>
                  <select className="field" value={to} onChange={(e) => setTo(e.target.value)}>
                    {grant.recipients.map((r) => (
                      <option key={r} value={r}>
                        {short(r, 14, 6)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button className="btn-ink" disabled={busy}>
                Pull {ticker(unit)}
              </button>
            </form>
          )}
          {canRevoke && (
            <button className="btn-line" disabled={busy} onClick={onRevoke}>
              Revoke grant
            </button>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </article>
  );
}

/* -------------------------------------------------------------- Grant form */

export type GrantRequest = {
  key: string;
  recipients: string[];
  /** "lovelace" or a token unit (policy + name). */
  unit: string;
  /** Limit per period, in base units of `unit`. */
  amount: bigint;
  periodDays: number;
  validUntil: number;
};

export function GrantForm({
  wallet,
  owners,
  busy,
  onSubmit,
}: {
  wallet: ConnectedWallet;
  owners: string[];
  busy: boolean;
  onSubmit: (r: GrantRequest) => void;
}) {
  const yearOut = new Date(Date.now() + 365 * DAY).toISOString().slice(0, 10);
  const [who, setWho] = useState("");
  const [amount, setAmount] = useState("20");
  const [unit, setUnit] = useState("lovelace");
  const [period, setPeriod] = useState("30");
  const [recipients, setRecipients] = useState("");
  const [until, setUntil] = useState(yearOut);
  const [error, setError] = useState("");

  return (
    <form
      className="grant-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        try {
          const key = keyFrom(who);
          if (owners.includes(key)) {
            throw new Error(
              "That key owns the account, and an owner can't also hold a grant. Grant to a different key: another account in your wallet, a teammate, or a merchant.",
            );
          }
          const limit = parse(amount, unit);
          const periodDays = Number(period);
          if (!Number.isInteger(periodDays) || periodDays < 1 || periodDays > 366) {
            throw new Error("The period is a whole number of days, from 1 to 366.");
          }
          const list = recipients
            .split(/[\s,]+/)
            .filter(Boolean)
            .map(checkAddress);
          if (list.length === 0) throw new Error("Add at least one address the money may go to.");
          if (list.length > 16) throw new Error("A grant can list up to 16 addresses.");
          const validUntil = new Date(`${until}T23:59:59Z`).getTime();
          if (!(validUntil > Date.now() + DAY)) throw new Error("Pick an end date at least a day from now.");
          onSubmit({ key, recipients: [...new Set(list)], unit, amount: limit, periodDays, validUntil });
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <p className="form-sentence">
        <label>
          <span className="sr-only">Who</span>
          <input
            className="field wide"
            placeholder="Their address or key hash"
            value={who}
            onChange={(e) => setWho(e.target.value)}
          />
        </label>{" "}
        may spend up to{" "}
        <label>
          <span className="sr-only">Amount</span>
          <input className="field num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>{" "}
        <label>
          <span className="sr-only">Currency</span>
          <select className="field" value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="lovelace">ADA</option>
            <option value={TEST_DOLLAR_UNIT}>tUSD (test dollar)</option>
          </select>
        </label>{" "}
        every{" "}
        <label>
          <span className="sr-only">Period in days</span>
          <input className="field num" inputMode="numeric" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </label>{" "}
        days, until{" "}
        <label>
          <span className="sr-only">End date</span>
          <input className="field" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
        , only to:
      </p>
      <label className="block">
        <span className="sr-only">Allowed addresses</span>
        <textarea
          className="field mono"
          rows={3}
          placeholder="addr_test1… (one per line, up to 16)"
          value={recipients}
          onChange={(e) => setRecipients(e.target.value)}
        />
      </label>
      <div className="form-row">
        <button
          type="button"
          className="link-button"
          onClick={() => setRecipients((r) => (r.trim() ? `${r.trim()}\n${wallet.address}` : wallet.address))}
        >
          Add my address
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn-ink" disabled={busy}>
        Write the grant
      </button>
    </form>
  );
}

/* --------------------------------------------------- Deposit and owner pay */

export function AmountForm({
  label,
  action,
  busy,
  withAddress,
  units = ["lovelace"],
  onSubmit,
}: {
  label: string;
  action: string;
  busy: boolean;
  withAddress?: boolean;
  /** Assets to choose from ("lovelace" or token units); the first is the default. */
  units?: string[];
  onSubmit: (qty: bigint, to: string | undefined, unit: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState(units[0] ?? "lovelace");
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        try {
          onSubmit(parse(amount, unit), withAddress ? checkAddress(to) : undefined, unit);
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <label>
        <span>{label}</span>
        <span className="suffix-field">
          <input className="field num" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
          {units.length > 1 ? (
            <select className="suffix-select" aria-label="Asset" value={unit} onChange={(e) => setUnit(e.target.value)}>
              {units.map((u) => (
                <option key={u} value={u}>
                  {ticker(u)}
                </option>
              ))}
            </select>
          ) : (
            <span aria-hidden="true">{ticker(unit)}</span>
          )}
        </span>
      </label>
      {withAddress && (
        <label className="grow">
          <span>to</span>
          <input className="field" placeholder="addr_test1…" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      )}
      <button className="btn-ink" disabled={busy}>
        {action}
      </button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

/* ----------------------------------------------------- Grant orchestration */

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Write a grant. A new key must first join the wallet's signer list
 * (propose, wait out the delay, apply), so that its signature alone can move
 * the wallet; Writ then limits what that signature may do.
 */
export async function writeGrant(
  account: WritAccount,
  req: GrantRequest,
  run: (label: string, build: () => Promise<import("@meshsdk/core").BuiltTx>, step?: string) => Promise<string>,
  note: (label: string, step: string) => void,
  chainNow: () => Promise<number>,
) {
  const label = "Write a grant";
  let v: AccountView = await account.view();
  const needsSigner = !v.members.includes(req.key);
  const total = needsSigner ? 3 : 1;

  if (needsSigner) {
    const pendingHasKey = v.pendingMembers?.members.includes(req.key);
    let applyAfter = v.pendingMembers?.applyAfter ?? 0;
    if (!pendingHasKey) {
      const members = [...new Set([...v.members, ...v.state.owners, ...v.state.grants.map((g) => g.key), req.key])];
      let after = 0;
      await run(
        label,
        async () => {
          const p = await account.proposeMembers(members);
          after = p.applyAfter;
          return p.built;
        },
        `Step 1 of ${total}: add their key to the wallet's signers`,
      );
      applyAfter = after;
    }
    // Settings only accepts the change once its delay has passed on chain.
    for (;;) {
      const now = await chainNow();
      if (now > applyAfter) break;
      const secs = Math.ceil((applyAfter - now) / 1000);
      note(label, `Step 2 of ${total}: the signer change can be confirmed in about ${secs} s`);
      await wait(Math.min(10_000, Math.max(3_000, applyAfter - now)));
    }
    await run(label, () => account.applyMembers(), `Step 2 of ${total}: confirm the signer change`);
    v = await account.view();
  }

  await run(
    label,
    () =>
      account.grant(req.key, {
        recipients: req.recipients,
        limits: [limitOf(req.unit, req.amount)],
        period: req.periodDays * DAY,
        validUntil: req.validUntil,
      }),
    `Step ${total} of ${total}: sign the grant`,
  );
}

/** A grant limit for `unit` ("lovelace" or policy + name). */
export function limitOf(unit: string, amount: bigint) {
  return unit === "lovelace" ? { policy: "", name: "", amount } : { policy: unit.slice(0, 56), name: unit.slice(56), amount };
}
