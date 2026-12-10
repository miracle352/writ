import type { AccountLoad } from "../useAccount";
import { DEPLOYMENT } from "../lib/deployment";
import { ada, date, days, short } from "../lib/format";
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
  const entry = state?.grants[0];
  const g = entry?.grant;
  const filled = Boolean(g);
  const now = Date.now();
  const limit = g?.limits[0]?.amount ?? 0n;
  const left = g ? remaining(g, now)[0] : 0n;
  const spent = limit - left;
  const pct = limit > 0n ? Number((spent * 1000n) / limit) / 10 : 0;
  const resets = g && g.periodEnd > now ? date(g.periodEnd) : null;

  return (
    <article className={`writ ${filled ? "is-filled" : ""}`} aria-busy={load.status === "loading"}>
      <header className="writ-head">
        <span>Writ no. 1</span>
        <span>Cardano preprod</span>
      </header>

      <p className="writ-body">
        This writ lets the key <Blank i={0}>{entry && short(entry.key, 6, 4)}</Blank> spend up to{" "}
        <Blank i={1}>{g && `${ada(limit)} ADA`}</Blank> every <Blank i={2}>{g && `${days(g.period)} days`}</Blank>,
        only to <Blank i={3}>{g && short(g.recipients[0], 10, 6)}</Blank>, until{" "}
        <Blank i={4}>{g && date(g.validUntil)}</Blank>.
      </p>

      <div className="writ-meter" aria-label={`${ada(spent)} of ${ada(limit)} ADA spent this period`}>
        <div className="writ-meter-track">
          <div className="writ-meter-fill" style={{ width: `${pct}%` }} />
        </div>
        <p>
          {filled ? (
            <>
              <strong>{ada(spent)} ADA</strong> spent this period, {ada(left)} left.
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
