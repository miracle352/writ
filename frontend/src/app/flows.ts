// Multi-transaction flows shared by the app and the checkout page.

import { launchAccountSettings, mintAccount, type GrantTerms, type WritDeployment } from "writ-off-chain";

/** Kept in a new account on top of what the customer adds, for its own minimum. */
export const ACCOUNT_RESERVE = 3_000_000n;
import type { BuiltTx } from "@meshsdk/core";
import { WRIT_ACTION_FEE, WRIT_FEE_ADDRESS } from "./accounts";
import type { ChainProvider } from "./provider";
import type { ConnectedWallet } from "./wallet";

type Run = (label: string, build: () => Promise<BuiltTx>, step?: string) => Promise<string>;
type Note = (label: string, step: string) => void;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Create an account owned by the connected wallet. With `grants`, the account
 * starts with them, and their keys are signers from the start, so they work
 * at once (no propose/apply wait).
 */
export async function createAccountFlow(p: {
  provider: ChainProvider;
  wallet: ConnectedWallet;
  run: Run;
  note: Note;
  label: string;
  grants?: Array<{ key: string; terms: GrantTerms }>;
  /** ADA the account starts with, put in by the same transaction that creates it. */
  lovelace?: bigint;
  /** Tokens the account starts with, in that same transaction. */
  assets?: { unit: string; quantity: string }[];
}): Promise<WritDeployment> {
  const input = { provider: p.provider as never, network: "preprod" as const, wallet: p.wallet.api as never };
  const total = 2;
  const box: { partial?: Awaited<ReturnType<typeof launchAccountSettings>>["partial"]; deployment?: WritDeployment } = {};
  await p.run(
    p.label,
    async () => {
      const r = await launchAccountSettings({
        ...input,
        applyDelay: 0,
        feeAddress: WRIT_FEE_ADDRESS,
        actionFee: WRIT_ACTION_FEE,
        grantKeys: p.grants?.map((g) => g.key),
      });
      box.partial = r.partial;
      return r.built;
    },
    `Step 1 of ${total}: set up the account's signers`,
  );
  // The wallet needs a moment to see its new UTxOs before the next seed is picked.
  p.note(p.label, `Step 2 of ${total}: waiting for your wallet to catch up`);
  await wait(8000);
  await p.run(
    p.label,
    async () => {
      const r = await mintAccount({ ...input, partial: box.partial!, grants: p.grants, lovelace: p.lovelace, assets: p.assets });
      box.deployment = r.deployment;
      return r.built;
    },
    `Step 2 of ${total}: create the account${p.grants?.length ? " with the grant in it" : ""}${p.lovelace || p.assets?.length ? " and fund it" : ""}`,
  );
  return box.deployment!;
}
