// Writ command line. Run through the Justfile, e.g. `just status`.
// Uses MNEMONIC as "your" wallet: the owner for owner commands, the grant
// holder for `pull`. The account it acts on is saved in writ-account.json.

import { MeshWallet, type Asset, type BuiltTx } from "@meshsdk/core";

import { lyingPull } from "./attack.js";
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
import { duePull, keyHashOf, TEST_DOLLAR_UNIT, mintTestDollars, launchAccountSettings, LOVELACE, mintAccount, remaining, WritAccount, type WritDeployment } from "./writ.js";
import { existsSync, readFileSync } from "node:fs";

const ADA = 1_000_000n;
const DAY = 86_400_000;

const ada = (n: string): Asset[] => [{ unit: "lovelace", quantity: (BigInt(Math.round(Number(n) * 1e6))).toString() }];
const fmtAda = (lovelace: bigint) => `${Number(lovelace) / 1e6} ADA`;
const fmtAsset = (unit: string, qty: bigint) =>
  unit === "lovelace" ? fmtAda(qty) : unit === TEST_DOLLAR_UNIT ? `${Number(qty) / 1e6} tUSD` : `${qty} ${unit.slice(0, 8)}…`;

/** A wallet from a mnemonic in an extra variable (e.g. ADMIN_MNEMONIC), or null if unset. */
async function walletFrom(words: string | undefined, provider: ChainProvider, networkId: number): Promise<MeshWallet | null> {
  if (!words?.trim()) return null;
  const w = new MeshWallet({ networkId: networkId as 0 | 1, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: words.trim().split(/\s+/) } });
  await w.init();
  return w;
}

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
      console.log(`grant ${key}\n  to:      ${grant.recipients.join(", ")}\n  left:    ${left.join(", ")} this period (${grant.period >= DAY ? `${grant.period / DAY} days` : `${grant.period / 3_600_000} hours`})\n  until:   ${new Date(grant.validUntil).toISOString()}`);
    }
  },

  /** create-account [fee address] [fee in ADA] [apply delay in ms] */
  /** create-account [fee address] [fee ada] [apply delay ms] [admin key hash: a cold admin, default the owner] */
  async "create-account"([feeAddress, feeAda = "1", applyDelay = "0", admin]) {
    const { env, wallet, provider, network } = await setup();
    const fee = feeAddress || (await wallet.getChangeAddress());
    if (admin && !/^[0-9a-f]{56}$/.test(admin)) die("admin must be a 56-character key hash (`just whoami` with the admin's wallet)");
    const base = { provider, network, wallet };
    const launched = await launchAccountSettings({
      ...base,
      applyDelay: Number(applyDelay),
      feeAddress: fee,
      actionFee: BigInt(Math.round(Number(feeAda) * 1e6)),
      admin: admin || undefined,
    });
    // A cold admin must co-sign the wallet's creation: it is named in the wallet script.
    const adminWallet = admin ? await walletFrom(process.env.ADMIN_MNEMONIC, provider, env.networkId) : null;
    if (admin && !adminWallet) die("A cold admin co-signs the account's creation: set ADMIN_MNEMONIC to the admin's words.");
    if (adminWallet && keyHashOf(await adminWallet.getChangeAddress()) !== admin) die("ADMIN_MNEMONIC is not the admin key given.");
    await send(provider, "settings", launched.built);
    const minted = await mintAccount({ ...base, partial: launched.partial });
    if (adminWallet) await minted.built.sign({ signers: [adminWallet] });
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

  /** grant <key hash> <recipient> <ada per period> [period: days, or 1h / 30m] [valid days] */
  async grant([key, recipient, perPeriod, periodDays = "30", validDays = "365"]) {
    if (!key || !recipient || !perPeriod) die("usage: grant <key hash> <recipient> <ada per period> [period days] [valid days]");
    const { account: a, provider } = await account();
    const built = await a.grant(key, {
      recipients: [recipient],
      limits: [{ ...LOVELACE, amount: BigInt(ada(perPeriod)[0]!.quantity) }],
      period: periodMs(periodDays),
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

  /** close [file]: owner closes the account for good; funds and deposits come back. */
  async close([file = ACCOUNT_FILE]) {
    const s = await setup();
    const deployment = loadDeployment(file);
    if (!deployment) die(`No ${file}.`);
    const a = new WritAccount({ provider: s.provider, network: s.network, wallet: s.wallet, deployment });
    await send(s.provider, "close", await a.close());
    console.log("Closed. The wallet's funds and every deposit are back in your wallet.");
  },

  /** reclaim-refs: owner takes the reference-script deposits back. */
  /** admin-close [file]: as the account's cold admin (MNEMONIC is the admin key), close the wallet alone and take its funds. */
  async "admin-close"([file = ACCOUNT_FILE]) {
    const s = await setup();
    const deployment = loadDeployment(file);
    if (!deployment) die(`No ${file}.`);
    const a = new WritAccount({ provider: s.provider, network: s.network, wallet: s.wallet, deployment });
    const me = keyHashOf(await s.wallet.getChangeAddress());
    if (me !== (deployment.admin ?? deployment.owner)) die(`This wallet (${me}) is not the account's admin.`);
    await send(s.provider, "admin close", await a.adminClose());
    console.log("The wallet is closed and its funds are in the admin's wallet. Settings stay with the owner.");
  },

  async "reclaim-refs"() {
    const { account: a, provider } = await account();
    const built = await a.reclaimReferenceScripts();
    if (!built) return console.log("No reference scripts to reclaim.");
    await send(provider, "reclaim-refs", built);
  },

  /**
   * keeper [seconds] [file]: as a grant holder, pull every grant when its
   * period starts, like a subscription. 0 seconds = one pass (for cron).
   * file: writ-account.json, or a JSON list of
   * { "account": <deployment or path>, "to"?: address, "ada"?: number }.
   */
  // A dishonest grant holder: moves `take` tUSD while writing `claim` into the datum, and
  // sends it straight to the node. Expect the node to refuse it; see src/attack.ts.
  async attack([take = "20", claim = "5", file]) {
    const s = await setup();
    const deployment = file ? loadDeployment(file) : loadDeployment();
    if (!deployment) die(`No account file: pass one, or run \`just create-account\` first.`);
    const a = new WritAccount({ provider: s.provider, network: s.network, wallet: s.wallet, deployment });
    const me = keyHashOf(await s.wallet.getChangeAddress());
    const before = (await a.view()).state.grants.find((g) => g.key === me);
    if (!before) die("Your wallet holds no grant on this account.");
    const to = before.grant.recipients[0];
    const units = (n: string) => [{ unit: TEST_DOLLAR_UNIT, quantity: (BigInt(Math.round(Number(n) * 1e6))).toString() }];
    console.log(`taking ${take} tUSD while the datum says ${claim} tUSD, sending it to the node...`);
    const built = await lyingPull(a, me, to, units(take), units(claim));
    await built.sign();
    try {
      await built.submit();
      die(`The node accepted it: ${built.txHash}. That would be a bug in Writ.`);
    } catch (e) {
      const why = describe(e);
      const script = why.includes("The PlutusV3 script failed") ? " (PlutusFailure: The PlutusV3 script failed)" : "";
      console.log(`refused by the node${script}:\n  ${why.slice(0, 400)}`);
    }
    const after = (await a.view()).state.grants.find((g) => g.key === me);
    console.log(`spent this period, before and after: ${JSON.stringify(before.grant.spent.map(String))} -> ${JSON.stringify(after?.grant.spent.map(String))}`);
  },

  async keeper([seconds = "60", file = ACCOUNT_FILE]) {
    const s = await setup();
    const key = keyHashOf(await s.wallet.getChangeAddress());
    const jobs = keeperJobs(file);
    if (jobs.length === 0) die(`No accounts in ${file}.`);
    console.log(`keeper for key ${key}: ${jobs.length} account(s), ${Number(seconds) > 0 ? `every ${seconds}s` : "one pass"}`);
    for (;;) {
      const now = await chainTime(s.provider);
      let failed = 0;
      for (const job of jobs) {
        const a = new WritAccount({ provider: s.provider, network: s.network, wallet: s.wallet, deployment: job.deployment });
        const tag = a.scripts.walletAddress.slice(0, 20) + "…";
        try {
          const v = await a.view();
          const g = v.state.grants.find((x) => x.key === key);
          if (!g) { console.log(`${tag} no grant for this key`); continue; }
          if (v.state.frozen) { console.log(`${tag} frozen, skipping`); continue; }
          const plan = job.ada === undefined ? undefined : [{ ...LOVELACE, amount: BigInt(Math.round(job.ada * 1e6)) }];
          const due = duePull(g.grant, now, plan);
          if (due.length === 0) { console.log(`${tag} nothing due until ${new Date(Math.max(g.grant.periodEnd, now)).toISOString()}`); continue; }
          const to = job.to ?? g.grant.recipients[0]!;
          await send(s.provider, `${tag} pull ${due.map((d) => fmtAsset(d.unit, BigInt(d.quantity))).join(" + ")}`, await a.pull(key, to, due));
        } catch (e) {
          // The ledger's own reason sits in `cause`; the outer message only says it refused.
          // Retrying on the next pass is safe: the validator caps what one period can take.
          console.log(`${tag} failed: ${describe(e)}`);
          failed++;
        }
      }
      // A single pass (cron, CI) reports failure through its exit code.
      if (Number(seconds) <= 0) {
        if (failed > 0) process.exit(1);
        return;
      }
      await new Promise((r) => setTimeout(r, Number(seconds) * 1000));
    }
  },

  /** mint-tusd [amount]: mint preprod test dollars to the MNEMONIC wallet. */
  async "mint-tusd"([amount = "100"]) {
    const { wallet, provider, network } = await setup();
    await send(provider, `mint ${amount} tUSD`, await mintTestDollars({ provider, network, wallet }, BigInt(Math.round(Number(amount) * 1e6))));
  },

  /** pay <address> <ada>: owner pays out. */
  async pay([to, amount]) {
    if (!to || !amount) die("usage: pay <address> <ada>");
    const { account: a, provider } = await account();
    await send(provider, "pay", await a.ownerPay(to, ada(amount)));
  },
};

/** A period in ms: "30" (days), "1h" or "30m". */
function periodMs(v: string): number {
  const m = /^(\d+(?:\.\d+)?)([hm]?)$/.exec(v.trim());
  if (!m) die(`Bad period "${v}": use days (30), hours (1h) or minutes (30m).`);
  const n = Number(m[1]);
  return Math.round(m[2] === "h" ? n * 3_600_000 : m[2] === "m" ? n * 60_000 : n * DAY);
}

function describe(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const cause = e instanceof Error ? (e as { cause?: unknown }).cause : undefined;
  if (cause === undefined) return msg;
  const why = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : JSON.stringify(cause);
  return `${msg}\n  ledger said: ${why.slice(0, 600)}`;
}

type KeeperJob = { deployment: WritDeployment; to?: string; ada?: number };

function keeperJobs(file: string): KeeperJob[] {
  if (!existsSync(file)) die(`No ${file}.`);
  const raw = JSON.parse(readFileSync(file, "utf-8"));
  const toDeployment = (d: unknown): WritDeployment => {
    const obj = typeof d === "string" ? JSON.parse(readFileSync(d, "utf-8")) : (d as Record<string, unknown>);
    return { ...(obj as WritDeployment), actionFee: BigInt(obj.actionFee as string) };
  };
  if (!Array.isArray(raw)) return [{ deployment: toDeployment(raw) }];
  return raw.map((j: { account: unknown; to?: string; ada?: number }) => ({ deployment: toDeployment(j.account), to: j.to, ada: j.ada }));
}

const [cmd = "status", ...args] = process.argv.slice(2);
const run = commands[cmd];
if (!run) die(`Unknown command ${cmd}. Commands: ${Object.keys(commands).join(", ")}`);
run(args).catch((e: unknown) => die(e instanceof Error ? e.message : String(e)));

export { ADA };
