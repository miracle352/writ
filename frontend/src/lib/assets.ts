// Assets the app knows how to show. A grant's limits and an account's balance
// can hold any native token; unknown ones show as a short policy id with no
// decimals.

import { TEST_DOLLAR } from "writ-off-chain";

export type AssetRef = { policy: string; name: string };

type Info = { ticker: string; decimals: number };

const KNOWN: Record<string, Info> = {
  lovelace: { ticker: "ADA", decimals: 6 },
  [TEST_DOLLAR.policy + TEST_DOLLAR.name]: { ticker: TEST_DOLLAR.ticker, decimals: TEST_DOLLAR.decimals },
};

export const unitOf = (a: AssetRef): string => (a.policy === "" ? "lovelace" : a.policy + a.name);

export function info(unit: string): Info {
  return KNOWN[unit] ?? { ticker: `${unit.slice(0, 6)}…`, decimals: 0 };
}

export const ticker = (unit: string): string => info(unit).ticker;

/** 25_000_000n of tUSD -> "25". */
export function fmt(qty: bigint, unit: string): string {
  const { decimals } = info(unit);
  const base = 10n ** BigInt(decimals);
  const n = Number(qty / base) + Number(qty % base) / Number(base);
  return n.toLocaleString("en-US", { maximumFractionDigits: Math.min(decimals, 2) });
}

/** "12.5" -> base units. Throws on anything that isn't a positive amount. */
export function parse(text: string, unit: string): bigint {
  const { decimals, ticker: t } = info(unit);
  const s = text.trim().replace(/,/g, "");
  const re = decimals > 0 ? new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`) : /^\d+$/;
  if (!re.test(s)) throw new Error(`Enter an amount in ${t}, like 20${decimals > 0 ? " or 2.5" : ""}`);
  const [whole, frac = ""] = s.split(".");
  const v = BigInt(whole!) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
  if (v <= 0n) throw new Error("The amount must be more than 0");
  return v;
}

/** "20 ADA and 25 tUSD" */
export function listAmounts(items: Array<{ qty: bigint; unit: string }>): string {
  const parts = items.map(({ qty, unit }) => `${fmt(qty, unit)} ${ticker(unit)}`);
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
