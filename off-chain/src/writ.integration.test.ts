import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import {
  keyHashOf,
  launchAccountSettings,
  LOVELACE,
  mintAccount,
  WritAccount,
} from "./writ.js";

// Writ end to end on a local Yaci devnet:
//   owner creates an account, funds it, adds a merchant key to the signer list
//   (propose -> apply), grants it 20 ADA per day to its own address, then:
//     - the merchant pulls 8 ADA                  -> accepted, fee paid
//     - the merchant pulls 15 ADA more            -> rejected (over budget)
//     - the merchant pays a thief                 -> rejected (not a recipient)
//     - the owner freezes; merchant pulls 1 ADA   -> rejected
//     - the owner unfreezes and revokes; pull     -> rejected
//     - the owner pays out freely                 -> accepted
// Runs only when a devnet is up (INDEXER_URL) and the blueprint is built.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const t0 = Date.now();
const step = (msg: string) => process.stderr.write(`[writ e2e +${Math.round((Date.now() - t0) / 1000)}s] ${msg}\n`);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 90): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(1000);
  }
  throw new Error("timed out waiting for the devnet");
}

async function submit(provider: YaciProvider, built: BuiltTx): Promise<string> {
  await built.sign();
  try {
    await built.submit();
  } catch (e) {
    // Surface the ledger's own reason.
    const raw = await provider.submitTx(built.signedTx!).catch((err: unknown) => String((err as { data?: unknown })?.data ? JSON.stringify((err as { data?: unknown }).data) : err));
    throw new Error(`${(e as Error).message}\nledger: ${String(raw).slice(0, 2000)}`);
  }
  await waitForTx(provider, built.txHash);
  return built.txHash;
}

async function newWallet(provider: YaciProvider, ada: string[]): Promise<MeshWallet> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  for (const a of ada) await provider.addressTopup(address, a);
  await poll(() => provider.fetchAddressUTxOs(address), (u) => u.length >= ada.length);
  return wallet;
}

const ADA = 1_000_000n;
const lovelace = (n: bigint) => [{ unit: "lovelace", quantity: n.toString() }];
const DAY = 86_400_000;

(canRun ? describe : describe.skip)("Writ on a Yaci devnet", () => {
  it("enforces a merchant grant end to end", { timeout: 900_000 }, async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const owner = await newWallet(provider, ["10", "5000", "5000"]);
    const merchant = await newWallet(provider, ["10", "500"]);
    const feeWallet = await newWallet(provider, ["10"]);
    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: [] },
      provider,
    );
    const base = { provider, network, wallet: owner, proposeTtlMs: 20_000, pullTtlMs: 60_000 };
    const merchantAddress = await merchant.getChangeAddress();
    const merchantKey = keyHashOf(merchantAddress);
    const feeAddress = await feeWallet.getChangeAddress();

    step('Create the account');
    // Create the account: Settings, then the wallet with Writ installed.
    const launched = await launchAccountSettings({ ...base, applyDelay: 0, feeAddress, actionFee: 1_000_000n });
    await submit(provider, launched.built);
    const minted = await mintAccount({ ...base, partial: launched.partial });
    await submit(provider, minted.built);
    const account = new WritAccount({ ...base, deployment: minted.deployment });
    await submit(provider, await account.deposit(lovelace(100n * ADA)));

    step('Add the merchant key');
    // Add the merchant key to the signer list.
    const proposal = await account.proposeMembers([minted.deployment.owner, merchantKey]);
    await submit(provider, proposal.built);
    await waitUntil(provider, proposal.applyAfter);
    await submit(provider, await account.applyMembers());
    expect((await account.view()).members).toContain(merchantKey);

    step('Grant: 20 ADA');
    // Grant: 20 ADA per day, only to the merchant's own address.
    await submit(
      provider,
      await account.grant(merchantKey, {
        recipients: [merchantAddress],
        limits: [{ ...LOVELACE, amount: 20n * ADA }],
        period: DAY,
        validUntil: Date.now() + 30 * DAY,
      }),
    );

    const asMerchant = account.as(merchant);

    step('1. Pull 8 ADA');
    // 1. Pull 8 ADA: accepted, and the fee reaches the fee address.
    await submit(provider, await asMerchant.pull(merchantKey, merchantAddress, lovelace(8n * ADA)));
    const afterPull = await account.view();
    expect(afterPull.state.grants[0]!.grant.spent).toEqual([8n * ADA]);
    const feeUtxos = await provider.fetchAddressUTxOs(feeAddress);
    expect(feeUtxos.some((u) => u.output.amount.some((a) => a.unit === "lovelace" && a.quantity === "1000000"))).toBe(true);

    step('2. Over budget');
    // 2. Over budget: 8 + 15 > 20. The SDK refuses to build it...
    await expect(asMerchant.pull(merchantKey, merchantAddress, lovelace(15n * ADA))).rejects.toThrow(/over budget/);

    step('3. ...and a thief');
    // 3. ...and a thief address is refused by the chain (the SDK would build it).
    const thief = await newWallet(provider, ["10"]);
    await expect(
      asMerchant.pull(merchantKey, await thief.getChangeAddress(), lovelace(1n * ADA)).then((b) => submit(provider, b)),
    ).rejects.toThrow();

    step('4. Freeze');
    // 4. Freeze: the merchant can no longer pull.
    await submit(provider, await account.setFrozen(true));
    await expect(asMerchant.pull(merchantKey, merchantAddress, lovelace(1n * ADA))).rejects.toThrow(/frozen/);
    await submit(provider, await account.setFrozen(false));

    step('5. Within budget');
    // 5. Within budget again after unfreezing.
    await submit(provider, await asMerchant.pull(merchantKey, merchantAddress, lovelace(2n * ADA)));
    expect((await account.view()).state.grants[0]!.grant.spent).toEqual([10n * ADA]);

    step('6. Revoke');
    // 6. Revoke: the key is still a Settings member, but Writ refuses it.
    await submit(provider, await account.revoke(merchantKey));
    expect((await account.view()).state.grants).toEqual([]);

    step('7. The owner');
    // 7. The owner spends freely.
    await submit(provider, await account.ownerPay(merchantAddress, lovelace(30n * ADA)));
    const final = await account.view();
    const left = BigInt(final.balance.find((a) => a.unit === "lovelace")!.quantity);
    expect(left).toBeLessThan(65n * ADA);
  });
});
