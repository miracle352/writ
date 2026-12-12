import { describe, expect, it } from "vitest";

import { chargeGrant, duePull, type Grant, LOVELACE, netOutflow, periodEnd, remaining } from "./writ.js";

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

describe("duePull (keeper)", () => {
  it("pulls the full limit when nothing was charged this period", () => {
    expect(duePull(grant(), day10)).toEqual([
      { unit: "lovelace", quantity: "20000000" },
      { unit: USDM.policy + USDM.name, quantity: "50" },
    ]);
  });
  it("pulls the plan amount, capped at the limit", () => {
    expect(duePull(grant(), day10, [{ ...LOVELACE, amount: 5_000_000n }])).toEqual([
      { unit: "lovelace", quantity: "5000000" },
    ]);
    expect(duePull(grant(), day10, [{ ...LOVELACE, amount: 99_000_000n }])).toEqual([
      { unit: "lovelace", quantity: "20000000" },
    ]);
  });
  it("waits once this period is charged, and pulls again next period", () => {
    const g = chargeGrant(grant(), ada(5_000_000n), day10);
    expect(duePull(g, day10 + 1_000)).toEqual([]);
    expect(duePull(g, day10 + DAY)).toHaveLength(2);
  });
  it("stops when the grant expires", () => {
    expect(duePull(grant({ validUntil: day10 }), day10)).toEqual([]);
  });
});

describe("mainnet readiness", () => {
  it("the same account has the same scripts on both networks, only the addresses differ", async () => {
    const { accountScripts } = await import("./writ.js");
    const d = {
      settingsSeed: { txHash: "ab".repeat(32), outputIndex: 0 },
      walletSeed: { txHash: "cd".repeat(32), outputIndex: 1 },
      owner: "11".repeat(28),
      applyDelay: 86_400_000,
      feeAddress:
        "addr_test1qrrn8nydpd4mneqklmhm8czywjr98yca660q3992ztzcjhk59r09l42rtr6n9mqpgqp83uldg89puk6pvc6nnsapllzs20vljx",
      actionFee: 1_000_000n,
    };
    const test = accountScripts(d, 0);
    const main = accountScripts(d, 1);
    expect(main.walletHash).toBe(test.walletHash);
    expect(main.writHash).toBe(test.writHash);
    expect(main.walletUnit).toBe(test.walletUnit);
    expect(main.walletAddress.startsWith("addr1")).toBe(true);
    expect(test.walletAddress.startsWith("addr_test1")).toBe(true);
    expect(main.refHolder.address.startsWith("addr1")).toBe(true);
  });
});
