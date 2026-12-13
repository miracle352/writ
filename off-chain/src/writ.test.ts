import { describe, expect, it } from "vitest";

import { serializeData } from "@meshsdk/core";
import { walletDatumToData } from "@contracts-library/meshjs";
import {
  accountScripts,
  chargeGrant,
  duePull,
  type Grant,
  isSubscribed,
  LOVELACE,
  netOutflow,
  periodEnd,
  remaining,
  stateToData,
  type WritDeployment,
  type WritState,
} from "./writ.js";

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

// isSubscribed reads the wallet datum from chain; here a fake provider serves
// one built the same way the SDK writes it.
describe("isSubscribed", () => {
  const MERCHANT = "979ce57ed2641489a0ed45ee1000f1a43de9a60db40dbdf364c30faf";
  const OWNER = "c733cc8d0b6bb9e416feefb3e044748653931dd69e0894aa12c5895e";
  const TO = "addr_test1qzteeet76fjpfzdqa4z7uyqq7xjrm6dxpk6qm00nvnpsltct5h08xjqnry4c770aj0qm40gy5wqkujpeucaguwk3zf7qxyf7hq";
  const account: WritDeployment = {
    settingsSeed: { txHash: "be9b47bd0cfde585edf00669af45ddb9d61e1e4a799dc97a704f97f83f715cb4", outputIndex: 0 },
    walletSeed: { txHash: "116a30242606ebceea06d32676ffba3d4dfa2a904da205aea0daeb591644fd40", outputIndex: 0 },
    owner: OWNER,
    applyDelay: 0,
    feeAddress: TO,
    actionFee: 1_000_000n,
  };
  const scripts = accountScripts(account, 0);
  const providerFor = (state: WritState) => ({
    fetchAddressUTxOs: async () => [
      {
        input: { txHash: "00".repeat(32), outputIndex: 0 },
        output: {
          address: scripts.walletAddress,
          amount: [{ unit: "lovelace", quantity: "10000000" }, { unit: scripts.walletUnit, quantity: "1" }],
          plutusData: serializeData(
            walletDatumToData({ spenders: [{ scriptHash: scripts.writHash, data: stateToData(state) }], depositors: [] }),
          ),
        },
      },
    ],
  });
  const withGrant = (over: Partial<Grant> = {}, frozen = false): WritState => ({
    owners: [OWNER],
    frozen,
    grants: [{ key: MERCHANT, grant: grant({ recipients: [TO], ...over }) }],
  });
  const check = (state: WritState, now = day10) =>
    isSubscribed({ provider: providerFor(state), network: "preprod", account, merchantKey: MERCHANT, now });

  it("is active with the full budget left in a fresh period", async () => {
    const s = await check(withGrant());
    expect(s.active).toBe(true);
    expect(s.remaining.map((r) => r.amount)).toEqual([20_000_000n, 50n]);
    expect(s.periodEndsAt).toBe(11 * DAY);
    expect(s.validUntil).toBe(100 * DAY);
  });

  it("is not active when the wallet is frozen", async () => {
    const s = await check(withGrant({}, true));
    expect(s.active).toBe(false);
    expect(s.remaining.map((r) => r.amount)).toEqual([0n, 0n]);
  });

  it("is not active once the grant has expired", async () => {
    const s = await check(withGrant({ validUntil: 5 * DAY }));
    expect(s.active).toBe(false);
    expect(s.validUntil).toBe(5 * DAY);
  });

  it("is not active when the grant was revoked", async () => {
    const s = await check({ owners: [OWNER], frozen: false, grants: [] });
    expect(s).toEqual({ active: false, remaining: [], periodEndsAt: null, validUntil: null });
  });

  it("stays active with nothing left when this period's budget is used up", async () => {
    const s = await check(withGrant({ periodEnd: 11 * DAY, spent: [20_000_000n, 50n] }));
    expect(s.active).toBe(true);
    expect(s.remaining.map((r) => r.amount)).toEqual([0n, 0n]);
    // The next period starts fresh.
    const next = await check(withGrant({ periodEnd: 11 * DAY, spent: [20_000_000n, 50n] }), 11 * DAY + 1_000);
    expect(next.remaining.map((r) => r.amount)).toEqual([20_000_000n, 50n]);
  });
});
