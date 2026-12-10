export const ada = (lovelace: bigint): string => {
  const whole = lovelace / 1_000_000n;
  const frac = Number(lovelace % 1_000_000n) / 1_000_000;
  const n = Number(whole) + frac;
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
};

export const short = (s: string, head = 6, tail = 4): string =>
  s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`;

export const date = (ms: number): string =>
  new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export const days = (ms: number): number => Math.round(ms / 86_400_000);

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}
