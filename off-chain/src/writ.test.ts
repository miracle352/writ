import { describe, expect, it } from "vitest";

import { chargeGrant, type Grant, LOVELACE, netOutflow, periodEnd, remaining } from "./writ.js";

// Unit tests for the SDK's mirror of the on-chain budget rules
// (on-chain/lib/writ/logic.ak). The SDK refuses to build a pull the
// validator would reject, so the two must agree.

const DAY = 86_400_000;
const USDM = { policy: "cc".repeat(28), name: "5553444d" };

const grant = (over: Partial<Grant> = {}): Grant => ({
  recipients: ["addr_test1..."],
  limits: [
    { ...LOVELACE, amount: 20_000_000n },
    { ...USDM, amount: 50n },
  ],
  period: DAY,
  validUntil: 100 * DAY,
  periodEnd: 0,
  spent: [0n, 0n],
  ...over,
});

const ada = (n: bigint) => netOutflow([{ unit: "lovelace", quantity: n.toString() }], []);
const day10 = 10 * DAY + 1_000;

describe("periodEnd", () => {
  it("is the next multiple of the period after the time", () => {
    expect(periodEnd(day10, DAY)).toBe(11 * DAY);
    expect(periodEnd(11 * DAY, DAY)).toBe(12 * DAY);
  });
});

describe("chargeGrant", () => {
  it("charges within the limit and moves to the current period", () => {
    const g = chargeGrant(grant(), ada(8_000_000n), day10);
    expect(g.periodEnd).toBe(11 * DAY);
    expect(g.spent).toEqual([8_000_000n, 0n]);
  });

  it("accumulates within the same period and refuses going over", () => {
    const g = chargeGrant(grant(), ada(15_000_000n), day10);
    expect(() => chargeGrant(g, ada(6_000_000n), day10 + 1000)).toThrow(/over budget/);
    expect(chargeGrant(g, ada(5_000_000n), day10).spent).toEqual([20_000_000n, 0n]);
  });

  it("resets in a new period", () => {
    const full = grant({ periodEnd: 10 * DAY, spent: [20_000_000n, 50n] });
    expect(chargeGrant(full, ada(1_000_000n), day10).spent).toEqual([1_000_000n, 0n]);
  });

  it("refuses an asset the grant does not list", () => {
    const other = netOutflow([{ unit: "dd".repeat(28) + "58", quantity: "1" }], []);
    expect(() => chargeGrant(grant(), other, day10)).toThrow(/does not allow/);
  });

  it("refuses going back to an earlier period", () => {
    expect(() => chargeGrant(grant({ periodEnd: 12 * DAY, spent: [0n, 0n] }), ada(1n), day10)).toThrow(/earlier period/);
  });

  it("charges stablecoins separately from ADA", () => {
    const out = netOutflow([{ unit: USDM.policy + USDM.name, quantity: "30" }], []);
    expect(chargeGrant(grant(), out, day10).spent).toEqual([0n, 30n]);
  });
});

describe("remaining", () => {
  it("shows what is left in the current period", () => {
    const g = chargeGrant(grant(), ada(8_000_000n), day10);
    expect(remaining(g, day10).map((a) => a.amount)).toEqual([12_000_000n, 50n]);
    expect(remaining(g, day10 + DAY).map((a) => a.amount)).toEqual([20_000_000n, 50n]);
  });
});
