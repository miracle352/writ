// A deliberately dishonest grant holder, to show the chain (not this SDK) enforces a grant.
//
// It builds a pull that moves `take` out of the wallet while the new datum records only `claim`,
// so the grant's budget looks barely touched. It skips every off-chain check, and skips local
// script evaluation too: it reuses the budget an honest pull needs, so the transaction reaches
// the node, which runs the Writ validator itself and refuses it. Nothing is spent but the
// time; a refused transaction never lands, so no collateral is taken.
import type { Asset, BuiltTx } from "@meshsdk/core";
import { chainTime } from "./chain.js";
import { asGrant, chargeGrant, type WritAccount } from "./writ.js";

type Action = { tag: string; index: number; budget: { mem: number | string; steps: number | string } };
type Evaluator = { evaluateTx: (...a: unknown[]) => Promise<Action[]>; [k: string]: unknown };

export async function lyingPull(account: WritAccount, key: string, to: string, take: Asset[], claim: Asset[]): Promise<BuiltTx> {
  // The SDK keeps these internal on purpose; an attacker would write their own.
  const a = account as unknown as {
    builder: { evaluator: Evaluator };
    spendParts: (p: unknown) => unknown[];
    build: (parts: unknown[]) => Promise<BuiltTx>;
    deployment: { feeAddress: string; actionFee: bigint };
    input: { provider: never };
  };
  const ev = a.builder.evaluator;
  const original = ev.evaluateTx.bind(ev);
  // Shadow evaluateTx on the evaluator itself, so its network settings still apply.
  const swap = (fn: Evaluator["evaluateTx"]) => Object.defineProperty(ev, "evaluateTx", { value: fn, configurable: true, writable: true });
  const restore = () => delete (ev as { evaluateTx?: unknown }).evaluateTx;

  // 1. The budget an honest pull of `claim` needs, measured by the real evaluator.
  let honest: Action[] = [];
  swap(async (...args) => (honest = await original(...args)));
  try {
    await account.pull(key, to, claim);
  } finally {
    restore();
  }

  // 2. The lie: `take` leaves, the datum says `claim`.
  const v = await account.view();
  const entry = v.state.grants.find((g) => g.key === key);
  if (!entry) throw new Error("This key has no grant on the account");
  const now = await chainTime(a.input.provider);
  const claimed = new Map(claim.map((x) => [x.unit, BigInt(x.quantity)]));
  const charged = chargeGrant(entry.grant, claimed, now - 60_000);
  const next = { ...v.state, grants: v.state.grants.map((g) => (g.key === key ? { key, grant: charged } : g)) };
  const parts = a.spendParts({
    view: v,
    next,
    redeemer: asGrant(key),
    signer: key,
    payouts: [
      { address: to, amount: take },
      { address: a.deployment.feeAddress, amount: [{ unit: "lovelace", quantity: (a.deployment.actionFee > 1_000_000n ? a.deployment.actionFee : 1_000_000n).toString() }] },
    ],
    fromWallet: take,
    validFrom: now - 60_000,
    validUntil: now + 600_000,
  });

  // 3. Skip local evaluation (it would refuse first) so the node gets to judge it.
  swap(async () => honest.map((x) => ({ ...x, budget: { mem: Math.round(Number(x.budget.mem) * 1.6), steps: Math.round(Number(x.budget.steps) * 1.6) } })));
  try {
    return await a.build(parts);
  } finally {
    restore();
  }
}
