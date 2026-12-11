import type { AccountLoad } from "../useAccount";
import { DEPLOYMENT } from "../lib/deployment";
import { date, days, short } from "../lib/format";
import { listAmounts, unitOf } from "../lib/assets";
import { remaining } from "../lib/writState";
import { Seal } from "./Seal";

function Blank({ i, children }: { i: number; children?: React.ReactNode }) {
  return (
    <span className="blank" style={{ "--i": i } as React.CSSProperties}>
      <span className="blank-ink">{children ?? " "}</span>
    </span>
  );
}

/** The live grant from preprod, written out as the permission it is. */
export function WritDoc({ load, onRetry }: { load: AccountLoad; onRetry: () => void }) {
  const state = load.data?.state;
  // The grant that shows the most: the one with the most assets in it.
  const entry = state?.grants.reduce<(typeof state.grants)[number] | undefined>(
    (best, x) => (!best || x.grant.limits.length > best.grant.limits.length ? x : best),
    undefined,
  );
  const g = entry?.grant;
  const filled = Boolean(g);
  const now = Date.now();
  const lefts = g ? remaining(g, now) : [];
  const rows = (g?.limits ?? []).map((l, i) => ({ unit: unitOf(l), limit: l.amount, left: lefts[i] ?? 0n }));
  const limits = listAmounts(rows.map((r) => ({ unit: r.unit, qty: r.limit })));
  const spentText = listAmounts(rows.map((r) => ({ unit: r.unit, qty: r.limit - r.left })));
  const leftText = listAmounts(rows.map((r) => ({ unit: r.unit, qty: r.left })));
  // The meter shows the share of the first asset's budget that is used.
  const first = rows[0];
  const pct = first && first.limit > 0n ? Number(((first.limit - first.left) * 1000n) / first.limit) / 10 : 0;
  const resets = g && g.periodEnd > now ? date(g.periodEnd) : null;

  return (
    <article className={`writ ${filled ? "is-filled" : ""}`} aria-busy={load.status === "loading"}>
      <header className="writ-head">
        <span>Writ no. 1</span>
        <span>Cardano preprod</span>
      </header>

      <p className="writ-body">
        This writ lets the key <Blank i={0}>{entry && short(entry.key, 6, 4)}</Blank> spend up to{" "}
        <Blank i={1}>{g && limits}</Blank> every <Blank i={2}>{g && `${days(g.period)} days`}</Blank>,
        only to <Blank i={3}>{g && short(g.recipients[0], 10, 6)}</Blank>, until{" "}
        <Blank i={4}>{g && date(g.validUntil)}</Blank>.
      </p>

      <div className="writ-meter" aria-label={`${spentText} of ${limits} spent this period`}>
        <div className="writ-meter-track">
          <div className="writ-meter-fill" style={{ width: `${pct}%` }} />
        </div>
        <p>
          {filled ? (
            <>
              <strong>{spentText}</strong> spent this period, {leftText} left.
              {resets && <> Resets {resets}.</>}
              {state?.frozen && <> The owner has frozen this account.</>}
            </>
          ) : load.status === "error" ? (
            <>
              Couldn't read preprod just now.{" "}
              <button className="link-button" onClick={onRetry}>
                Try again
              </button>
            </>
          ) : load.status === "ok" ? (
            "This account has no grants right now."
          ) : (
            "Reading the grant from preprod…"
          )}
        </p>
      </div>

      <footer className="writ-foot">
        <div className="writ-sign">
          <span className="writ-sign-line">{state && short(state.owners[0], 8, 6)}</span>
          <span className="writ-sign-label">Signed by the account owner</span>
        </div>
        <Seal hash={DEPLOYMENT.writHash} />
      </footer>
    </article>
  );
}
