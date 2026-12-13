// Writ off-chain: scoped spending permissions (grants) for the contracts-library
// Smart Wallet. See ../../spec/writ.md.
//
// An account is three things on chain:
//   1. a Settings instance holding the wallet's signer list (owner + grant keys,
//      threshold 1), changed through Settings' propose -> delay -> apply;
//   2. a Smart Wallet (NFT-guarded UTxO) parameterised by that Settings and an
//      admin key;
//   3. the `writ` withdraw-0 spender, installed in the wallet's `spenders` map,
//      whose state (owners, frozen flag, grants) lives in the wallet datum.
//
// This module is framework-agnostic (no Node-only imports), so a frontend can
// use it with a browser wallet.

import {
  type Asset,
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  type IFetcher,
  mint,
  mConStr0,
  mConStr1,
  type NetworkInput,
  networkConfig,
  output,
  type PartEntry,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  serializeNativeScript,
  spend,
  stringToHex,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";
import {
  addressToData,
  applyParts,
  closeParts,
  credentialToData,
  launchParts,
  proposalTiming,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  type SettingsParams,
  settingsScript,
  settingsScriptAddress,
  slotStart,
  smartWalletScript,
  smartWalletScriptAddress,
  walletConfigToData,
  walletDatumToData,
  walletDepositParts,
  walletCloseParts,
  walletMintParts,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";

import { validatorCode } from "./blueprint.js";
import { chainTime } from "./chain.js";

// ---------------------------------------------------------------------------
// Types (mirror on-chain/lib/writ/types.ak)
// ---------------------------------------------------------------------------

/** One asset and an amount of it. Lovelace is policy "" and name "". */
export type Allowance = { policy: string; name: string; amount: bigint };

export type Grant = {
  /** Bech32 addresses this key may pay. */
  recipients: string[];
  /** Max net outflow per period, per asset. */
  limits: Allowance[];
  /** Period length, POSIX ms. */
  period: number;
  /** Unusable after this POSIX ms. */
  validUntil: number;
  /** End of the charged period; 0 = none yet. */
  periodEnd: number;
  /** Charged outflow in that period, aligned with `limits`. */
  spent: bigint[];
};

export type WritState = {
  owners: string[];
  frozen: boolean;
  grants: Array<{ key: string; grant: Grant }>;
};

/** A new grant, before anything is charged against it. */
export type GrantTerms = Omit<Grant, "periodEnd" | "spent">;

export const LOVELACE: Pick<Allowance, "policy" | "name"> = { policy: "", name: "" };

/** Everything needed to re-derive an account's scripts. Public chain data. */
export type WritDeployment = {
  /** UTxO spent to launch the account's Settings instance. */
  settingsSeed: { txHash: string; outputIndex: number };
  /** UTxO spent to mint the wallet NFT. */
  walletSeed: { txHash: string; outputIndex: number };
  /** Owner payment key hash: owns Writ, proposes/applies Settings changes, and is the admin unless `admin` is set. */
  owner: string;
  /**
   * Smart Wallet admin key hash, if not the owner: a cold key that alone can
   * close the wallet (see `adminClose`). Fixed at creation, part of the wallet
   * script. Absent means the owner is the admin, as in every earlier account.
   */
  admin?: string;
  /** Minimum ms between proposing a new signer and applying it. */
  applyDelay: number;
  /** Where the per-action fee goes, and how much it is (lovelace). */
  feeAddress: string;
  actionFee: bigint;
};

export const WALLET_TOKEN_NAME = stringToHex("writ");

/**
 * tUSD, a test dollar for preprod and devnets: a native policy with no
 * conditions, so anyone can mint it. It stands in for a stablecoin (USDM,
 * USDA, iUSD) in demos; never treat it as money. 6 decimals, like USDM.
 */
export const TEST_DOLLAR = {
  script: { type: "all" as const, scripts: [] as never[] },
  policy: "d441227553a0f1a965fee7d60a0f724b368dd1bddbc208730fccebcf",
  name: stringToHex("tUSD"),
  ticker: "tUSD",
  decimals: 6,
};
export const TEST_DOLLAR_UNIT = TEST_DOLLAR.policy + TEST_DOLLAR.name;

/** Mint `amount` (base units) of tUSD to the paying wallet. */
export async function mintTestDollars(input: Pick<WritInput, "provider" | "network" | "wallet">, amount: bigint): Promise<BuiltTx> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider as never });
  const { changeAddress } = await builder.readPayer(input.wallet);
  return builder.build(
    [
      mint.native({ script: TEST_DOLLAR.script, assets: { [TEST_DOLLAR.name]: amount } }),
      output({ address: changeAddress, value: [{ unit: TEST_DOLLAR_UNIT, quantity: amount.toString() }] }),
    ] as PartEntry[],
    { payer: input.wallet },
  );
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

const bool = (b: boolean): Data => (b ? mConStr1([]) : mConStr0([]));

export function allowanceToData(a: Allowance): Data {
  return mConStr0([a.policy, a.name, a.amount]);
}

export function grantToData(g: Grant): Data {
  return mConStr0([
    g.recipients.map(addressToData),
    g.limits.map(allowanceToData),
    g.period,
    g.validUntil,
    g.periodEnd,
    g.spent,
  ]);
}

export function stateToData(s: WritState): Data {
  return mConStr0([
    s.owners,
    bool(s.frozen),
    new Map<Data, Data>(s.grants.map(({ key, grant }) => [key, grantToData(grant)])),
  ]);
}

export const asOwner = (): Data => mConStr0([]);
export const asGrant = (key: string): Data => mConStr1([key]);

// ---------------------------------------------------------------------------
// Decoding (inline datum JSON -> types)
// ---------------------------------------------------------------------------

type J = {
  constructor?: number | bigint;
  fields?: J[];
  list?: J[];
  map?: { k: J; v: J }[];
  bytes?: string;
  int?: number | bigint;
};

const int = (j: J | undefined) => BigInt(j?.int ?? 0);

/** Constructor index, or null. Every JS object has a `constructor`, so check its type. */
function ctor(j: J | undefined): number | null {
  const c = j?.constructor;
  return typeof c === "number" || typeof c === "bigint" ? Number(c) : null;
}
const bytes = (j: J | undefined) => j?.bytes ?? "";

/** Rebuild a bech32 address from its Plutus `Address` data. */
function addressFromData(j: J, networkId: number): string {
  const [payment, stakeOpt] = j.fields ?? [];
  const pay = { kind: ctor(payment) === 0 ? "key" : "script", hash: bytes(payment!.fields![0]) };
  let stake: string | undefined;
  if (ctor(stakeOpt) === 0) {
    const inline = stakeOpt!.fields![0]!; // StakeCredential: Inline(cred)
    const cred = inline.fields![0]!;
    stake = bytes(cred.fields![0]);
  }
  return bech32FromHashes(pay.kind as "key" | "script", pay.hash, stake, networkId);
}

// Kept separate so the address helper can be swapped for a browser-safe one.
import { serializeAddressObj, pubKeyAddress, scriptAddress } from "@meshsdk/core";
function bech32FromHashes(
  kind: "key" | "script",
  hash: string,
  stake: string | undefined,
  networkId: number,
): string {
  const addr = kind === "key" ? pubKeyAddress(hash, stake) : scriptAddress(hash, stake);
  return serializeAddressObj(addr, networkId);
}

export function grantFromJson(j: J, networkId: number): Grant {
  const [recipients, limits, period, validUntil, periodEnd, spent] = j.fields ?? [];
  return {
    recipients: (recipients?.list ?? []).map((a) => addressFromData(a, networkId)),
    limits: (limits?.list ?? []).map((a) => ({
      policy: bytes(a.fields![0]),
      name: bytes(a.fields![1]),
      amount: int(a.fields![2]),
    })),
    period: Number(int(period)),
    validUntil: Number(int(validUntil)),
    periodEnd: Number(int(periodEnd)),
    spent: (spent?.list ?? []).map(int),
  };
}

export function stateFromJson(j: J, networkId: number): WritState {
  const [owners, frozen, grants] = j.fields ?? [];
  return {
    owners: (owners?.list ?? []).map(bytes),
    frozen: ctor(frozen) === 1,
    grants: (grants?.map ?? []).map(({ k, v }) => ({ key: bytes(k), grant: grantFromJson(v, networkId) })),
  };
}

// ---------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------

function writCode(): string {
  return validatorCode("writ.writ.withdraw");
}

const keyCred = (hash: string) => ({ kind: "key", hash }) as const;

export function settingsParamsFor(d: WritDeployment): SettingsParams {
  return {
    seedUtxo: d.settingsSeed,
    proposeAuth: keyCred(d.owner),
    applyAuth: keyCred(d.owner),
    applyDelay: d.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

/** Every script and identifier of an account, derived from its deployment. */
export function accountScripts(d: WritDeployment, networkId: 0 | 1) {
  const settings = settingsScript(settingsParamsFor(d));
  const settingsPolicy = resolveScriptHash(settings.code, settings.version);
  const wallet = smartWalletScript({
    seedUtxo: d.walletSeed,
    settingsPolicy,
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: WALLET_TOKEN_NAME,
    admin: keyCred(d.admin ?? d.owner),
  });
  const walletHash = resolveScriptHash(wallet.code, wallet.version);
  const writ: PlutusScript = {
    code: applyParamsToScript(
      writCode(),
      [
        credentialToData({ kind: "script", hash: walletHash }),
        WALLET_TOKEN_NAME,
        addressToData(d.feeAddress),
        d.actionFee,
      ],
      "Mesh",
    ),
    version: "V3",
  };
  return {
    settings,
    settingsPolicy,
    settingsAddress: settingsScriptAddress(settings, networkId),
    wallet,
    walletHash,
    walletAddress: smartWalletScriptAddress(wallet, networkId),
    walletUnit: walletHash + WALLET_TOKEN_NAME,
    writ,
    writHash: resolveScriptHash(writ.code, writ.version),
    refHolder: refHolder(d.owner, networkId),
  };
}

/**
 * Where an account keeps its reference scripts: a native-script address that
 * only the owner's key unlocks. The owner's wallet doesn't treat it as its own,
 * so it won't spend the scripts by accident, and the owner can take the
 * deposit back with `reclaimReferenceScripts`.
 */
export function refHolder(owner: string, networkId: 0 | 1) {
  const script = { type: "sig" as const, keyHash: owner };
  const { address, scriptCbor } = serializeNativeScript(script, undefined, networkId);
  return { script, address: address as string, scriptCbor: scriptCbor as string };
}

// ---------------------------------------------------------------------------
// Pure rules (mirror on-chain/lib/writ/logic.ak)
// ---------------------------------------------------------------------------

export function periodEnd(time: number, period: number): number {
  return (Math.floor(time / period) + 1) * period;
}

/** Net outflow per unit ("lovelace" or policy+name) given wallet value in and out. */
export function netOutflow(valueIn: Asset[], valueOut: Asset[]): Map<string, bigint> {
  const m = new Map<string, bigint>();
  for (const a of valueIn) m.set(a.unit, (m.get(a.unit) ?? 0n) + BigInt(a.quantity));
  for (const a of valueOut) m.set(a.unit, (m.get(a.unit) ?? 0n) - BigInt(a.quantity));
  return m;
}

export const unitOf = (a: Pick<Allowance, "policy" | "name">) =>
  a.policy === "" ? "lovelace" : a.policy + a.name;

/**
 * Charge an outflow against a grant at a given lower validity bound. Returns
 * the grant after the charge, or throws the reason it would be rejected.
 */
export function chargeGrant(grant: Grant, outflow: Map<string, bigint>, lowerBound: number): Grant {
  const end = periodEnd(lowerBound, grant.period);
  if (end < grant.periodEnd) throw new Error("validity range is in an earlier period");
  const base = end === grant.periodEnd ? grant.spent : grant.spent.map(() => 0n);
  for (const [unit, qty] of outflow) {
    if (qty > 0n && !grant.limits.some((l) => unitOf(l) === unit)) {
      throw new Error(`grant does not allow moving ${unit}`);
    }
  }
  const spent = grant.limits.map((l, i) => {
    const out = outflow.get(unitOf(l)) ?? 0n;
    const total = base[i]! + (out > 0n ? out : 0n);
    if (total > l.amount) {
      throw new Error(`over budget for ${unitOf(l)}: ${total} > ${l.amount} this period`);
    }
    return total;
  });
  return { ...grant, periodEnd: end, spent };
}

/** How much of each limited asset is still available in the current period. */
export function remaining(grant: Grant, now: number): Allowance[] {
  const same = periodEnd(now, grant.period) === grant.periodEnd;
  return grant.limits.map((l, i) => ({ ...l, amount: l.amount - (same ? grant.spent[i]! : 0n) }));
}

/** Where a merchant's grant stands right now. */
export type Subscription = {
  /** The grant exists, the wallet is not frozen, and it has not expired. */
  active: boolean;
  /** What the merchant can still pull this period (zero if inactive). */
  remaining: Allowance[];
  /** When the current period ends (POSIX ms), or null if there is no grant. */
  periodEndsAt: number | null;
  /** When the grant expires (POSIX ms), or null if there is no grant. */
  validUntil: number | null;
};

/** The subscription a merchant key holds in a decoded WritState. */
export function subscriptionStatus(state: WritState, merchantKey: string, now: number): Subscription {
  const entry = state.grants.find((g) => g.key === merchantKey);
  if (!entry) return { active: false, remaining: [], periodEndsAt: null, validUntil: null };
  const g = entry.grant;
  const active = !state.frozen && now < g.validUntil;
  return {
    active,
    remaining: active ? remaining(g, now) : g.limits.map((l) => ({ ...l, amount: 0n })),
    periodEndsAt: periodEnd(now, g.period),
    validUntil: g.validUntil,
  };
}

/**
 * Is a customer's account subscribed to this merchant? Reads the account's
 * Writ state from chain; needs no wallet. For gating content on a server:
 * `if (!(await isSubscribed({ provider, network, account, merchantKey })).active) deny()`.
 */
export async function isSubscribed(input: {
  provider: Pick<IFetcher, "fetchAddressUTxOs">;
  network: NetworkInput;
  /** The customer's account (its deployment JSON). */
  account: WritDeployment;
  /** The merchant's payment key hash (the grant key). */
  merchantKey: string;
  now?: number;
}): Promise<Subscription> {
  const networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
  const scripts = accountScripts(input.account, networkId);
  const [walletUtxo] = await input.provider.fetchAddressUTxOs(scripts.walletAddress, scripts.walletUnit);
  if (!walletUtxo?.output.plutusData) throw new Error("Account not found on chain");
  const walletJson = deserializeDatum<J>(walletUtxo.output.plutusData);
  const entry = (walletJson.fields?.[0]?.map ?? []).find(({ k }) => bytes(k) === scripts.writHash);
  if (!entry) throw new Error("Writ is not installed on this wallet");
  return subscriptionStatus(stateFromJson(entry.v, networkId), input.merchantKey, input.now ?? Date.now());
}

/**
 * What a subscription keeper should pull now: nothing if the grant has
 * expired or was already charged this period, else `plan` (default: the full
 * limit of every asset), capped at what is left.
 */
export function duePull(grant: Grant, now: number, plan?: Allowance[]): Asset[] {
  if (now >= grant.validUntil) return [];
  const charged =
    periodEnd(now, grant.period) === grant.periodEnd && grant.spent.some((x) => x > 0n);
  if (charged) return [];
  const left = remaining(grant, now);
  const want = plan ?? grant.limits;
  return want
    .map((w) => {
      const l = left.find((x) => unitOf(x) === unitOf(w));
      const amount = l ? (w.amount < l.amount ? w.amount : l.amount) : 0n;
      return { unit: unitOf(w), quantity: amount.toString() };
    })
    .filter((a) => BigInt(a.quantity) > 0n);
}

// ---------------------------------------------------------------------------
// Chain helpers
// ---------------------------------------------------------------------------

export function keyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`${address} has no payment key`);
  return pubKeyHash;
}

function settingsDatumFromJson(j: J): SettingsDatum {
  const [current, next, nextApply] = j.fields ?? [];
  const some = (x: J | undefined) => (ctor(x) === 0 ? x!.fields![0]! : null);
  const n = some(next);
  const na = some(nextApply);
  return {
    current: jsonToData(current!),
    next: n ? jsonToData(n) : null,
    nextApply: na ? Number(int(na)) : null,
  };
}

/** Plutus JSON (from deserializeDatum) back to Mesh Data. */
function jsonToData(j: J): Data {
  const c = ctor(j);
  if (c !== null) return mConStr(c, (j.fields ?? []).map(jsonToData));
  if (j.list) return j.list.map(jsonToData);
  if (j.map) return new Map(j.map.map(({ k, v }) => [jsonToData(k), jsonToData(v)]));
  if (j.bytes !== undefined) return j.bytes;
  return BigInt(j.int ?? 0);
}

function mConStr(alternative: number, fields: Data[]): Data {
  return { alternative, fields };
}

/** Members from a WalletConfig settings value. */
function membersFromJson(j: J): string[] {
  return (j.fields?.[0]?.list ?? []).map(bytes);
}

export type AccountView = {
  walletUtxo: UTxO;
  settingsUtxo: UTxO;
  state: WritState;
  settings: SettingsDatum;
  members: string[];
  pendingMembers: { members: string[]; applyAfter: number } | null;
  /** Wallet value without the NFT, for display. */
  balance: Asset[];
  /**
   * The account's reference scripts, when published. Spends then point at
   * them instead of carrying the scripts: a pull drops from ~12.5 KB to
   * ~1.5 KB.
   */
  refs: { wallet?: UTxO; writ?: UTxO };
};

// ---------------------------------------------------------------------------
// The account
// ---------------------------------------------------------------------------

export type WritInput = {
  provider: IFetcher & { submitTx(tx: string): Promise<string> };
  network: NetworkInput;
  /** The wallet that pays, signs and (for owner actions) holds the owner key. */
  wallet: TxWallet;
  /**
   * Validity window of a signer-list proposal (ms). Settings counts its delay
   * from the window's end. 180 s suits public networks; a devnet can go lower.
   */
  proposeTtlMs?: number;
  /**
   * Validity window of a grant spend (ms, default PULL_TTL_MS). The node only
   * accepts bounds it can translate to slots; a small devnet's horizon is a
   * few minutes, so use ~60 s there.
   */
  pullTtlMs?: number;
};

/** Smallest fee output the builder will create (Cardano's min-UTxO for a plain output). */
export const MIN_FEE_OUTPUT = 1_000_000n;
const maxBig = (a: bigint, b: bigint) => (a > b ? a : b);

/** ADA locked in an account's Settings UTxO (refundable on close). */
export const SETTINGS_LOVELACE = 5_000_000n;

/** contracts-library labels the wallet output of its parts "wallet". */
const WALLET_OUTPUT_LABEL = "wallet";

/** A new wallet whose datum already holds a grant needs ~2 ADA; leave room. */
export const STARTING_LOVELACE_WITH_GRANTS = 3_000_000n;

/** Validity window used for grant spends. Must fit inside one grant period. */
export const PULL_TTL_MS = 10 * 60_000;

/**
 * Step 1 of creating an account: launch its Settings instance with the owner
 * as the only signer. Returns the partial deployment to pass to `mintAccount`.
 */
export async function launchAccountSettings(
  input: WritInput & {
    applyDelay: number;
    feeAddress: string;
    actionFee: bigint;
    /**
     * Keys to list as signers from the start, next to the owner: the keys of
     * grants `mintAccount` will create, so they work without a propose/apply.
     */
    grantKeys?: string[];
    /** A cold admin key hash for the Smart Wallet; default: the owner. */
    admin?: string;
  },
): Promise<{ built: BuiltTx; partial: Omit<WritDeployment, "walletSeed"> }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider as never });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (!seed) throw new Error("No UTxOs in the wallet");
  const owner = keyHashOf(changeAddress);
  const partial = {
    settingsSeed: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    owner,
    applyDelay: input.applyDelay,
    feeAddress: input.feeAddress,
    actionFee: input.actionFee,
    ...(input.admin !== undefined && input.admin !== owner ? { admin: input.admin } : {}),
  };
  const settings = settingsScript(settingsParamsFor({ ...partial, walletSeed: partial.settingsSeed }));
  const networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
  const parts = launchParts({
    script: settings,
    seedUtxo: toMeshUtxo(seed),
    datum: {
      current: walletConfigToData({ members: [...new Set([owner, ...(input.grantKeys ?? [])])], threshold: 1 }),
      next: null,
      nextApply: null,
    },
    applyAuth: keyCred(owner),
    networkId,
    // The library's default (1.5 ADA) is too little once a proposal stores a
    // second signer list next to the current one, and proposeParts keeps the
    // input's lovelace as is. 5 ADA covers the owner plus 8 grant keys.
    minUtxoLovelace: SETTINGS_LOVELACE,
  });
  return { built: await builder.build(parts, { payer: input.wallet }), partial };
}

/**
 * Step 2 of creating an account: mint the Smart Wallet NFT with Writ installed
 * (owner only, no grants) and register Writ's stake credential.
 */
export async function mintAccount(
  input: WritInput & {
    partial: Omit<WritDeployment, "walletSeed">;
    /**
     * Grants the account starts with. Writ checks the whole initial state when
     * it is registered in this transaction. Their keys must already be signers
     * (`grantKeys` in `launchAccountSettings`) to be usable.
     */
    grants?: Array<{ key: string; terms: GrantTerms }>;
    /**
     * Lovelace the new wallet starts with. contracts-library always mints the
     * wallet with 1.5 ADA, which is below the ledger's minimum once the datum
     * holds a grant; this replaces that output (same address, NFT and datum)
     * with one holding this much. Defaults to 3 ADA when `grants` are given.
     */
    lovelace?: bigint;
    /** Native tokens the new wallet starts with (e.g. a stablecoin deposit). */
    assets?: Asset[];
  },
): Promise<{ built: BuiltTx; deployment: WritDeployment }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider as never });
  const { utxos } = await builder.readPayer(input.wallet);
  const seed = utxos.find(
    (u) => !(u.txHash === input.partial.settingsSeed.txHash && u.outputIndex === input.partial.settingsSeed.outputIndex),
  );
  if (!seed) throw new Error("No UTxOs in the wallet");
  const deployment: WritDeployment = {
    ...input.partial,
    walletSeed: { txHash: seed.txHash, outputIndex: seed.outputIndex },
  };
  const networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
  const s = accountScripts(deployment, networkId);
  const state: WritState = {
    owners: [deployment.owner],
    frozen: false,
    grants: (input.grants ?? []).map(({ key, terms }) => ({
      key,
      grant: { ...terms, periodEnd: 0, spent: terms.limits.map(() => 0n) },
    })),
  };
  const datum = { spenders: [{ scriptHash: s.writHash, data: stateToData(state) }], depositors: [] };
  const parts = walletMintParts({
    script: s.wallet,
    walletTokenName: WALLET_TOKEN_NAME,
    seedUtxo: toMeshUtxo(seed),
    datum,
    admin: keyCred(deployment.admin ?? deployment.owner),
    registerScripts: [s.writ],
    networkId,
  });
  const tokens = (input.assets ?? []).filter((a) => a.unit !== "lovelace" && BigInt(a.quantity) > 0n);
  const startWith =
    input.lovelace ?? (input.grants?.length || tokens.length ? STARTING_LOVELACE_WITH_GRANTS : undefined);
  const finalParts =
    startWith === undefined
      ? parts
      : parts.map((part) =>
          (part as { kind?: string; label?: string }).kind === "output" &&
          (part as { label?: string }).label === WALLET_OUTPUT_LABEL
            ? output({
                label: WALLET_OUTPUT_LABEL,
                address: s.walletAddress,
                value: [
                  { unit: "lovelace", quantity: startWith.toString() },
                  { unit: s.walletUnit, quantity: "1" },
                  ...tokens,
                ],
                datum: { type: "inline", data: walletDatumToData(datum) },
              })
            : part,
        );
  return { built: await builder.build(finalParts as PartEntry[], { payer: input.wallet }), deployment };
}

/** A created account: read it and build its transactions. */
export class WritAccount {
  readonly deployment: WritDeployment;
  readonly networkId: 0 | 1;
  readonly scripts: ReturnType<typeof accountScripts>;
  private readonly input: WritInput;
  private readonly builder: TxBuilder;

  constructor(input: WritInput & { deployment: WritDeployment }) {
    this.input = input;
    this.deployment = input.deployment;
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.scripts = accountScripts(input.deployment, this.networkId);
    this.builder = new TxBuilder({ network: input.network, provider: input.provider as never });
  }

  /** Same account, acting through another wallet (e.g. a grant holder's). */
  as(wallet: TxWallet): WritAccount {
    return new WritAccount({ ...this.input, wallet, deployment: this.deployment });
  }

  async view(): Promise<AccountView> {
    const p = this.input.provider;
    const [walletUtxo] = await p.fetchAddressUTxOs(this.scripts.walletAddress, this.scripts.walletUnit);
    const [settingsUtxo] = await p.fetchAddressUTxOs(
      this.scripts.settingsAddress,
      this.scripts.settingsPolicy + SETTINGS_TOKEN_NAME,
    );
    if (!walletUtxo || !settingsUtxo) throw new Error("Account not found on chain");
    const walletJson = deserializeDatum<J>(walletUtxo.output.plutusData!);
    const spenders = walletJson.fields?.[0]?.map ?? [];
    const entry = spenders.find(({ k }) => bytes(k) === this.scripts.writHash);
    if (!entry) throw new Error("Writ is not installed on this wallet");
    const settingsJson = deserializeDatum<J>(settingsUtxo.output.plutusData!);
    const [current, next, nextApply] = settingsJson.fields ?? [];
    const refs = await this.findRefs();
    const pendingValue = ctor(next) === 0 ? next!.fields![0]! : null;
    return {
      walletUtxo,
      settingsUtxo,
      state: stateFromJson(entry.v, this.networkId),
      settings: settingsDatumFromJson(settingsJson),
      members: membersFromJson(current!),
      pendingMembers: pendingValue
        ? { members: membersFromJson(pendingValue), applyAfter: Number(int(nextApply!.fields![0])) }
        : null,
      balance: walletUtxo.output.amount.filter((a) => a.unit !== this.scripts.walletUnit),
      refs,
    };
  }

  /** Reference scripts at the holder address. A failed lookup means "none". */
  private async findRefs(): Promise<AccountView["refs"]> {
    let utxos: UTxO[] = [];
    try {
      utxos = await this.input.provider.fetchAddressUTxOs(this.scripts.refHolder.address);
    } catch {
      return {};
    }
    const holding = (hash: string) => utxos.find((u) => u.output.scriptHash === hash && u.output.scriptRef);
    return { wallet: holding(this.scripts.walletHash), writ: holding(this.scripts.writHash) };
  }

  // --- Close -------------------------------------------------------------------

  /**
   * Owner closes the account in one transaction: burns the wallet NFT and
   * unregisters Writ (Smart Wallet Close), closes the Settings instance, and
   * takes back the reference-script deposits. Everything the wallet held, and
   * every deposit, goes back to the owner's wallet. Every grant ends with it.
   */
  async close(): Promise<BuiltTx> {
    const v = await this.view();
    const owner = keyCred(this.deployment.owner);
    const held = [v.refs.wallet, v.refs.writ].filter((x): x is UTxO => Boolean(x));
    return this.build([
      ...walletCloseParts({
        script: this.scripts.wallet,
        walletTokenName: WALLET_TOKEN_NAME,
        walletUtxo: v.walletUtxo,
        admin: keyCred(this.deployment.admin ?? this.deployment.owner),
        deregisterScripts: [this.scripts.writ],
      }),
      ...closeParts({ script: this.scripts.settings, settingsUtxo: v.settingsUtxo, applyAuth: owner }),
      ...held.map((utxo) => spend.native({ utxo, script: this.scripts.refHolder.scriptCbor })),
    ] as PartEntry[]);
  }

  /**
   * The admin closes the wallet alone: burns the NFT, deregisters Writ and
   * takes everything the wallet holds, with no owner signature. This is how a
   * cold admin cuts off a leaked owner key. The Settings instance and any
   * reference scripts stay with the owner (`close` takes them back).
   */
  async adminClose(): Promise<BuiltTx> {
    const v = await this.view();
    return this.build(
      walletCloseParts({
        script: this.scripts.wallet,
        walletTokenName: WALLET_TOKEN_NAME,
        walletUtxo: v.walletUtxo,
        admin: keyCred(this.deployment.admin ?? this.deployment.owner),
        deregisterScripts: [this.scripts.writ],
      }) as PartEntry[],
    );
  }

  // --- Reference scripts --------------------------------------------------------

  /**
   * Owner publishes the wallet and Writ scripts as reference scripts (only the
   * ones not published yet). Costs a refundable deposit of about 25 ADA per
   * script; every later spend of the account is then ~11 KB smaller.
   */
  async publishReferenceScripts(): Promise<BuiltTx | null> {
    const refs = await this.findRefs();
    const missing = [
      !refs.wallet && this.scripts.wallet,
      !refs.writ && this.scripts.writ,
    ].filter((x): x is PlutusScript => Boolean(x));
    if (missing.length === 0) return null;
    return this.build(
      missing.map((script) => output({ address: this.scripts.refHolder.address, value: [], scriptRef: script })) as PartEntry[],
    );
  }

  /** Owner takes the reference-script deposits back. Spends work as before, only bigger. */
  async reclaimReferenceScripts(): Promise<BuiltTx | null> {
    const refs = await this.findRefs();
    const held = [refs.wallet, refs.writ].filter((x): x is UTxO => Boolean(x));
    if (held.length === 0) return null;
    return this.build([
      guard.pubKey({ keyHash: this.deployment.owner }),
      ...held.map((utxo) => spend.native({ utxo, script: this.scripts.refHolder.scriptCbor })),
    ] as PartEntry[]);
  }

  // --- Funding ---------------------------------------------------------------

  /** Anyone can top the wallet up (no depositor scripts installed). */
  async deposit(assets: Asset[]): Promise<BuiltTx> {
    const v = await this.view();
    const parts = walletDepositParts({
      script: this.scripts.wallet,
      walletUtxo: v.walletUtxo,
      datum: { spenders: [{ scriptHash: this.scripts.writHash, data: stateToData(v.state) }], depositors: [] },
      deposit: assets,
    });
    return this.build(parts);
  }

  // --- Signer list (Settings) -------------------------------------------------

  /** Propose the wallet's signer list: owners plus every grant key (and `extra`). */
  async proposeMembers(members: string[]): Promise<{ built: BuiltTx; applyAfter: number }> {
    const v = await this.view();
    const validFrom = await chainTime(this.input.provider);
    const timing = { validFrom, applyDelay: this.deployment.applyDelay, ttlMs: this.input.proposeTtlMs ?? 180_000 };
    const parts = proposeParts({
      ...timing,
      script: this.scripts.settings,
      settingsUtxo: v.settingsUtxo,
      datum: v.settings,
      newValue: walletConfigToData({ members: [...new Set(members)], threshold: 1 }),
      proposeAuth: keyCred(this.deployment.owner),
    });
    return { built: await this.build(parts), applyAfter: proposalTiming(timing).nextApply };
  }

  /** Apply the pending signer list once its delay has passed. */
  async applyMembers(): Promise<BuiltTx> {
    const v = await this.view();
    const parts = applyParts({
      script: this.scripts.settings,
      settingsUtxo: v.settingsUtxo,
      datum: v.settings,
      validFrom: await chainTime(this.input.provider),
      applyAuth: keyCred(this.deployment.owner),
    });
    return this.build(parts);
  }

  // --- Owner actions on Writ's state --------------------------------------------

  /** Owner rewrites Writ's state (grant, revoke, freeze), moving no funds. */
  async setState(next: WritState): Promise<BuiltTx> {
    const v = await this.view();
    return this.build(
      this.spendParts({
        view: v,
        next,
        redeemer: asOwner(),
        signer: this.deployment.owner,
        payouts: [],
      }),
    );
  }

  /** Add (or replace) a grant. The key must already be a Settings member to use it. */
  async grant(key: string, terms: GrantTerms): Promise<BuiltTx> {
    const v = await this.view();
    const grant: Grant = { ...terms, periodEnd: 0, spent: terms.limits.map(() => 0n) };
    const grants = v.state.grants.filter((g) => g.key !== key).concat([{ key, grant }]);
    return this.setState({ ...v.state, grants });
  }

  async revoke(key: string): Promise<BuiltTx> {
    const v = await this.view();
    return this.setState({ ...v.state, grants: v.state.grants.filter((g) => g.key !== key) });
  }

  async setFrozen(frozen: boolean): Promise<BuiltTx> {
    const v = await this.view();
    return this.setState({ ...v.state, frozen });
  }

  /** Owner pays out freely. */
  async ownerPay(to: string, amount: Asset[]): Promise<BuiltTx> {
    const v = await this.view();
    return this.build(
      this.spendParts({
        view: v,
        next: v.state,
        redeemer: asOwner(),
        signer: this.deployment.owner,
        payouts: [{ address: to, amount }],
      }),
    );
  }

  // --- Grant holder -----------------------------------------------------------

  /**
   * Grant holder pulls `amount` to `to` (one of its recipients), paying the
   * Writ fee and the network fee from its own wallet.
   */
  async pull(key: string, to: string, amount: Asset[]): Promise<BuiltTx> {
    const v = await this.view();
    const entry = v.state.grants.find((g) => g.key === key);
    if (!entry) throw new Error("This key has no grant on the account");
    if (v.state.frozen) throw new Error("The account is frozen");
    const now = await chainTime(this.input.provider);
    const lower = slotStart(this.builder, now);
    const end = periodEnd(lower, entry.grant.period);
    const until = Math.min(lower + (this.input.pullTtlMs ?? PULL_TTL_MS), end, entry.grant.validUntil);
    if (until <= lower) throw new Error("The grant has expired");
    const outflow = netOutflow(amount, []);
    const charged = chargeGrant(entry.grant, outflow, lower);
    const next: WritState = {
      ...v.state,
      grants: v.state.grants.map((g) => (g.key === key ? { key, grant: charged } : g)),
    };
    const payouts = [{ address: to, amount }];
    if (this.deployment.actionFee > 0n) {
      payouts.push({
        address: this.deployment.feeAddress,
        // An output needs ~1 ADA to exist, so pay at least that much.
        amount: [{ unit: "lovelace", quantity: maxBig(this.deployment.actionFee, MIN_FEE_OUTPUT).toString() }],
      });
    }
    return this.build(
      this.spendParts({
        view: v,
        next,
        redeemer: asGrant(key),
        signer: key,
        payouts,
        fromWallet: amount,
        validFrom: lower,
        validUntil: until,
      }),
    );
  }

  // --- Internals --------------------------------------------------------------

  private spendParts(p: {
    view: AccountView;
    next: WritState;
    redeemer: Data;
    signer: string;
    payouts: { address: string; amount: Asset[] }[];
    /** What leaves the wallet (defaults to all payouts). */
    fromWallet?: Asset[];
    validFrom?: number;
    validUntil?: number;
  }): PartEntry[] {
    const fromWallet = p.fromWallet ?? p.payouts.flatMap((x) => x.amount);
    const out = netOutflow(p.view.walletUtxo.output.amount, fromWallet);
    const change: Asset[] = [...out]
      .filter(([, q]) => q > 0n)
      .map(([unit, q]) => ({ unit, quantity: q.toString() }));
    for (const [unit, q] of out) {
      if (q < 0n) throw new Error(`The wallet does not hold enough ${unit}`);
    }
    const bounded = p.validFrom !== undefined || p.validUntil !== undefined;
    return [
      guard.pubKey({ keyHash: p.signer }),
      withdrawal.plutus({
        script: scriptSource(this.scripts.writ, p.view.refs.writ),
        redeemer: { data: p.redeemer },
        amount: 0n,
      }),
      bounded && validity({ from: p.validFrom, until: p.validUntil }),
      spend.plutus({
        utxo: p.view.walletUtxo,
        script: scriptSource(this.scripts.wallet, p.view.refs.wallet),
        redeemer: { data: walletSpendRedeemer() },
      }),
      referenceInput({ utxo: p.view.settingsUtxo }),
      ...p.payouts.map((x) => output({ address: x.address, value: x.amount })),
      output({
        label: "wallet",
        address: this.scripts.walletAddress,
        value: change,
        datum: {
          type: "inline",
          data: walletDatumToData({
            spenders: [{ scriptHash: this.scripts.writHash, data: stateToData(p.next) }],
            depositors: [],
          }),
        },
      }),
    ] as PartEntry[];
  }

  private build(parts: PartEntry[]): Promise<BuiltTx> {
    return this.builder.build(parts, { payer: this.input.wallet });
  }
}

/** The script itself, or a pointer to the output that holds it. */
function scriptSource(script: PlutusScript, ref: UTxO | undefined) {
  if (!ref) return script;
  return {
    reference: ref,
    scriptHash: resolveScriptHash(script.code, script.version),
    version: script.version,
  };
}
