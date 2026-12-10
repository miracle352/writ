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

/** "12.5" -> 12_500_000n. Throws on anything that isn't a positive ADA amount. */
export function parseAda(text: string): bigint {
  const t = text.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,6})?$/.test(t)) throw new Error("Enter an amount in ADA, like 20 or 2.5");
  const [whole, frac = ""] = t.split(".");
  const v = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
  if (v <= 0n) throw new Error("The amount must be more than 0");
  return v;
}
