// "Running on its own": when the scheduled keeper last pulled from the
// keeper-live account, read from chain. Renders nothing until it knows, and
// nothing at all if the read fails or no pull is found.
import { useEffect, useState } from "react";
import { KEEPER_LIVE, txUrl } from "../lib/deployment";
import { readTxs } from "../lib/koios";

type Pull = { hash: string; time: number };

function ago(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "less than a minute ago";
  if (min < 90) return `${min} minute${min === 1 ? "" : "s"} ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}

export default function KeeperPulse({ className = "" }: { className?: string }) {
  const [last, setLast] = useState<Pull | null>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    const load = () =>
      readTxs([KEEPER_LIVE.walletAddress], ctl.signal)
        .then((txs) => {
          const pull = txs.find((t) => t.time > 0 && !KEEPER_LIVE.setupTxs.includes(t.hash.slice(0, 8)));
          setLast(pull ?? null);
        })
        .catch(() => setLast(null));
    load();
    const reload = setInterval(load, 5 * 60_000);
    const clock = setInterval(() => tick((n) => n + 1), 60_000);
    return () => {
      ctl.abort();
      clearInterval(reload);
      clearInterval(clock);
    };
  }, []);

  if (!last) return null;
  return (
    <a className={`keeper-pulse ${className}`} href={txUrl(last.hash)} target="_blank" rel="noreferrer">
      <span className="keeper-pulse-dot" aria-hidden="true" />
      Running on its own: last automatic pull {ago(Date.now() - last.time)}
    </a>
  );
}
