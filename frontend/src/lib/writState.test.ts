import { describe, expect, it } from "vitest";
import datum from "./fixtures/wallet-datum.json";
import { remaining, writStateFromWalletDatum } from "./writState";
import { parseAda } from "./format";

const WRIT = "e23c6716109acf88f190c232dfb11820845a4b2636ed26f018d79548";
const MERCHANT_KEY = "979ce57ed2641489a0ed45ee1000f1a43de9a60db40dbdf364c30faf";
const MERCHANT_ADDR =
  "addr_test1qzteeet76fjpfzdqa4z7uyqq7xjrm6dxpk6qm00nvnpsltct5h08xjqnry4c770aj0qm40gy5wqkujpeucaguwk3zf7qxyf7hq";

describe("reading the preprod demo account", () => {
  const state = writStateFromWalletDatum(datum, WRIT, 0)!;

  it("finds the owner and the merchant's grant", () => {
    expect(state.owners).toEqual(["c733cc8d0b6bb9e416feefb3e044748653931dd69e0894aa12c5895e"]);
    expect(state.frozen).toBe(false);
    expect(state.grants.map((g) => g.key)).toEqual([MERCHANT_KEY]);
  });

  it("decodes the grant terms, including the recipient address", () => {
    const g = state.grants[0].grant;
    expect(g.recipients).toEqual([MERCHANT_ADDR]);
    expect(g.limits).toEqual([{ policy: "", name: "", amount: 20_000_000n }]);
    expect(g.period).toBe(30 * 86_400_000);
    expect(g.spent).toEqual([8_000_000n]);
  });

  it("works out what is left, and resets after the period", () => {
    const g = state.grants[0].grant;
    expect(remaining(g, g.periodEnd - 1)).toEqual([12_000_000n]);
    expect(remaining(g, g.periodEnd)).toEqual([20_000_000n]);
  });

  it("returns null when the wallet has no Writ spender", () => {
    expect(writStateFromWalletDatum(datum, "00".repeat(28), 0)).toBeNull();
  });
});

describe("parseAda", () => {
  it("reads whole and decimal amounts", () => {
    expect(parseAda("20")).toBe(20_000_000n);
    expect(parseAda("2.5")).toBe(2_500_000n);
    expect(parseAda("1,000.000001")).toBe(1_000_000_001n);
  });
  it("refuses zero, negatives and too many decimals", () => {
    expect(() => parseAda("0")).toThrow();
    expect(() => parseAda("-1")).toThrow();
    expect(() => parseAda("1.0000001")).toThrow();
  });
});
