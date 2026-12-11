// Writ command line. Run through the Justfile, e.g. `just status`.
// Uses MNEMONIC as "your" wallet: the owner for owner commands, the grant
// holder for `pull`. The account it acts on is saved in writ-account.json.

import type { Asset, BuiltTx } from "@meshsdk/core";

import { hasBundledBlueprint } from "./blueprint.js";
import { chainTime } from "./chain.js";
import {
  ACCOUNT_FILE,
  type ChainProvider,
  createWalletFromEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  waitForTx,
  waitUntil,
} from "./node.js";
import { keyHashOf, launchAccountSettings, LOVELACE, mintAccount, remaining, WritAccount } from "./writ.js";

const ADA = 1_000_000n;
const DAY = 86_400_000;

const ada = (n: string): Asset[] => [{ unit: "lovelace", quantity: (BigInt(Math.round(Number(n) * 1e6))).toString() }];
const fmtAda = (lovelace: bigint) => `${Number(lovelace) / 1e6} ADA`;

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function setup() {
  if (!hasBundledBlueprint()) die("No blueprint: run `just build` first.");
  const res = loadEnv();
  if (!res.ok) die(`Missing in off-chain/.env: ${res.missing.join(", ")} (see .env.example)`);
  const { wallet, provider } = await createWalletFromEnv(res.env);
  const network = await resolveNetwork(res.env, provider);
  return { env: res.env, wallet, provider, network };
}

async function send(provider: ChainProvider, label: string, built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  process.stdout.write(`${label}: ${built.txHash} ... `);
  await waitForTx(provider, built.txHash);
  console.log("confirmed");
  return built.txHash;
}

async function account() {
  const s = await setup();
  const deployment = loadDeployment();
  if (!deployment) die(`No ${ACCOUNT_FILE}: run \`just create-account\` first.`);
  return { ...s, account: new WritAccount({ provider: s.provider, network: s.network, wallet: s.wallet, deployment }) };
}

const commands: Record<string, (args: string[]) => Promise<void>> = {
  async whoami() {
    const { wallet } = await setup();
    const address = await wallet.getChangeAddress();
    console.log(`address:  ${address}\nkey hash: ${keyHashOf(address)}`);
  },

  async status() {
    const { account: a, provider } = await account();
    const v = await a.view();
    const now = await chainTime(provider);
    console.log(`wallet:   ${a.scripts.walletAddress}`);
    console.log(`writ:     ${a.scripts.writHash}`);
    console.log(`balance:  ${v.balance.map((x) => (x.unit === "lovelace" ? fmtAda(BigInt(x.quantity)) : `${x.quantity} ${x.unit}`)).join(", ")}`);
    console.log(`owners:   ${v.state.owners.join(", ")}`);
    console.log(`signers:  ${v.members.join(", ")}`);
    if (v.pendingMembers) console.log(`pending:  ${v.pendingMembers.members.join(", ")} (from ${new Date(v.pendingMembers.applyAfter).toISOString()})`);
    console.log(`frozen:   ${v.state.frozen}`);
    for (const { key, grant } of v.state.grants) {
      const left = remaining(grant, now).map((l) => (l.policy === "" ? fmtAda(l.amount) : `${l.amount} ${l.policy}${l.name}`));
      console.log(`grant ${key}\n  to:      ${grant.recipients.join(", ")}\n  left:    ${left.join(", ")} this period (${grant.period / DAY} days)\n  until:   ${new Date(grant.validUntil).toISOString()}`);
    }
  },

  /** create-account [fee address] [fee in ADA] [apply delay in ms] */
  async "create-account"([feeAddress, feeAda = "1", applyDelay = "0"]) {
    const { wallet, provider, network } = await setup();
    const fee = feeAddress ?? (await wallet.getChangeAddress());
    const base = { provider, network, wallet };
    const launched = await launchAccountSettings({
      ...base,
      applyDelay: Number(applyDelay),
      feeAddress: fee,
      actionFee: BigInt(Math.round(Number(feeAda) * 1e6)),
    });
    await send(provider, "settings", launched.built);
    const minted = await mintAccount({ ...base, partial: launched.partial });
    await send(provider, "wallet  ", minted.built);
    saveDeployment(minted.deployment);
    console.log(`Saved ${ACCOUNT_FILE}. Fund it with \`just deposit <ada>\`.`);
  },

  async deposit([amount]) {
    if (!amount) die("usage: deposit <ada>");
    const { account: a, provider } = await account();
    await send(provider, "deposit", await a.deposit(ada(amount)));
  },

  /** add-key <key hash>: put a key on the wallet's signer list (propose, wait, apply). */
  async "add-key"([key]) {
    if (!key) die("usage: add-key <key hash>");
    const { account: a, provider } = await account();
    const v = await a.view();
    const members = [...v.state.owners, ...v.state.grants.map((g) => g.key), ...v.members, key];
    const proposal = await a.proposeMembers(members);
    await send(provider, "propose", proposal.built);
    console.log(`waiting until ${new Date(proposal.applyAfter).toISOString()} ...`);
    await waitUntil(provider, proposal.applyAfter);
    await send(provider, "apply  ", await a.applyMembers());
  },

  /** grant <key hash> <recipient> <ada per period> [period days] [valid days] */
  async grant([key, recipient, perPeriod, periodDays = "30", validDays = "365"]) {
    if (!key || !recipient || !perPeriod) die("usage: grant <key hash> <recipient> <ada per period> [period days] [valid days]");
    const { account: a, provider } = await account();
    const built = await a.grant(key, {
      recipients: [recipient],
      limits: [{ ...LOVELACE, amount: BigInt(ada(perPeriod)[0]!.quantity) }],
      period: Number(periodDays) * DAY,
      validUntil: (await chainTime(provider)) + Number(validDays) * DAY,
    });
    await send(provider, "grant", built);
  },

  /** pull <recipient> <ada>: as a grant holder (MNEMONIC is the grant key). */
  async pull([to, amount]) {
    if (!to || !amount) die("usage: pull <recipient> <ada>");
    const { account: a, provider, wallet } = await account();
    const key = keyHashOf(await wallet.getChangeAddress());
    await send(provider, "pull", await a.pull(key, to, ada(amount)));
  },

  async revoke([key]) {
    if (!key) die("usage: revoke <key hash>");
    const { account: a, provider } = await account();
    await send(provider, "revoke", await a.revoke(key));
  },

  async freeze() {
    const { account: a, provider } = await account();
    await send(provider, "freeze", await a.setFrozen(true));
  },

  async unfreeze() {
    const { account: a, provider } = await account();
    await send(provider, "unfreeze", await a.setFrozen(false));
  },

  /** publish-refs: owner puts the account's scripts on chain once, so every spend is ~11 KB smaller. */
  async "publish-refs"() {
    const { account: a, provider } = await account();
    const built = await a.publishReferenceScripts();
    if (!built) return console.log("Reference scripts are already published.");
    await send(provider, "publish-refs", built);
    console.log(`Held at ${a.scripts.refHolder.address} (only the owner can unlock it).`);
  },

  /** reclaim-refs: owner takes the reference-script deposits back. */
  async "reclaim-refs"() {
    const { account: a, provider } = await account();
    const built = await a.reclaimReferenceScripts();
    if (!built) return console.log("No reference scripts to reclaim.");
    await send(provider, "reclaim-refs", built);
  },

  /** pay <address> <ada>: owner pays out. */
  async pay([to, amount]) {
    if (!to || !amount) die("usage: pay <address> <ada>");
    const { account: a, provider } = await account();
    await send(provider, "pay", await a.ownerPay(to, ada(amount)));
  },
};

const [cmd = "status", ...args] = process.argv.slice(2);
const run = commands[cmd];
if (!run) die(`Unknown command ${cmd}. Commands: ${Object.keys(commands).join(", ")}`);
run(args).catch((e: unknown) => die(e instanceof Error ? e.message : String(e)));

export { ADA };
