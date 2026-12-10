// Node-only helpers for the CLI and tests: environment, chain provider,
// a mnemonic wallet, network timing, and the saved account deployment.
// Exported from "writ-off-chain/node" so they never reach a browser bundle.

import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  customNetwork,
  KoiosProvider,
  MeshWallet,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";

import { chainTime } from "./chain.js";
import type { WritDeployment } from "./writ.js";

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

export type ChainProvider = BlockfrostProvider | KoiosProvider | YaciProvider;

/**
 * Where chain data comes from. Any Blockfrost-compatible endpoint works:
 * blockfrost.io (project id), Demeter's Blockfrost port (URL with key), or a
 * self-hosted one. Koios is supported too. A running devnet wins over all.
 */
export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost-url"; url: string }
  | { kind: "blockfrost-project"; projectId: string }
  | { kind: "koios"; token: string }
  | { kind: "koios-url"; url: string };

export type WritEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult = { ok: true; env: WritEnv } | { ok: false; missing: string[] };

const demeterUrl = (network: Network, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

/**
 * Read `../.env` (network + devnet connection) and the gitignored
 * `.env.local` / `.env` (secrets) without overriding what is already set.
 *
 * Provider, first match wins:
 *   INDEXER_URL            local devnet (written by `just -f devnet/Justfile dev`)
 *   BLOCKFROST_URL         any Blockfrost-compatible base URL (key included)
 *   BLOCKFROST_PROJECT_ID  blockfrost.io
 *   DEMETER_API_KEY        Demeter's Blockfrost port
 *   KOIOS_TOKEN            Koios (hosted, with a token)
 *   KOIOS_URL              any Koios endpoint, e.g. https://preprod.koios.rest/api/v1 (public, no key)
 */
export function loadEnv(envFiles = ["../.env", ".env.local", ".env"]): EnvResult {
  for (const path of envFiles) if (existsSync(path)) loadDotenv({ path, override: false });
  const v = (k: string) => (process.env[k] ?? "").trim();

  const network = (v("CARDANO_NETWORK") || "preprod") as Network;
  const missing: string[] = [];
  if (!(network in NETWORK_IDS)) missing.push("CARDANO_NETWORK (preview | preprod | mainnet)");

  let provider: ProviderConfig | null = null;
  if (v("INDEXER_URL")) provider = { kind: "yaci", url: v("INDEXER_URL"), adminUrl: v("YACI_ADMIN_URL") || undefined };
  else if (v("BLOCKFROST_URL")) provider = { kind: "blockfrost-url", url: v("BLOCKFROST_URL") };
  else if (v("BLOCKFROST_PROJECT_ID")) provider = { kind: "blockfrost-project", projectId: v("BLOCKFROST_PROJECT_ID") };
  else if (v("DEMETER_API_KEY")) provider = { kind: "blockfrost-url", url: demeterUrl(network, v("DEMETER_API_KEY")) };
  else if (v("KOIOS_TOKEN")) provider = { kind: "koios", token: v("KOIOS_TOKEN") };
  else if (v("KOIOS_URL")) provider = { kind: "koios-url", url: v("KOIOS_URL") };
  else missing.push("a provider: BLOCKFROST_URL, BLOCKFROST_PROJECT_ID, DEMETER_API_KEY, KOIOS_TOKEN or KOIOS_URL");

  if (!v("MNEMONIC")) missing.push("MNEMONIC");
  if (missing.length > 0 || !provider) return { ok: false, missing };
  return {
    ok: true,
    env: { network, networkId: NETWORK_IDS[network], provider, mnemonic: v("MNEMONIC").split(/\s+/) },
  };
}

export function createProvider(config: ProviderConfig, network: Network): ChainProvider {
  switch (config.kind) {
    case "yaci":
      return config.adminUrl ? new YaciProvider(config.url, config.adminUrl) : new YaciProvider(config.url);
    case "blockfrost-url":
      return new BlockfrostProvider(config.url);
    case "blockfrost-project":
      return new BlockfrostProvider(config.projectId);
    case "koios":
      return new KoiosProvider(network === "mainnet" ? "api" : network, config.token);
    case "koios-url": {
      // MeshJS sends "Authorization: Bearer undefined" when no token is given;
      // public Koios rejects it and fetchAddressUTxOs then returns [] silently.
      const koios = new KoiosProvider(config.url);
      const ax = (koios as unknown as { _axiosInstance?: { defaults: { headers: Record<string, unknown> } } })._axiosInstance;
      if (ax) delete ax.defaults.headers.Authorization;
      return koios;
    }
  }
}

/**
 * The network to build for. A public network is known by name; a local devnet
 * gets a `customNetwork` with its own slot clock from the indexer.
 */
export async function resolveNetwork(env: WritEnv, provider: ChainProvider): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;
  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // Older indexers have no /genesis: keep the defaults.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({ name: "devnet", magic, systemStart: time * 1000 - slot * slotLengthMs, slotLengthMs, epochLength });
}

export async function createWalletFromEnv(env: WritEnv): Promise<{ wallet: MeshWallet; provider: ChainProvider }> {
  const provider = createProvider(env.provider, env.network);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { wallet, provider };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until a transaction's outputs are visible to the provider. */
export async function waitForTx(provider: ChainProvider, txHash: string, timeoutMs = 300_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await provider.fetchUTxOs(txHash)).length > 0) return;
    } catch {
      // Not indexed yet.
    }
    await wait(2000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

/** Wait until the chain's latest block reaches `time` (POSIX ms). */
export async function waitUntil(provider: ChainProvider, time: number, timeoutMs = 600_000): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline) throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}

// --- Saved account ---------------------------------------------------------

/** Public chain data only (seed UTxOs, key hashes, fee terms): safe to commit. */
export const ACCOUNT_FILE = "writ-account.json";

export function saveDeployment(d: WritDeployment, path = ACCOUNT_FILE): void {
  writeFileSync(path, `${JSON.stringify({ ...d, actionFee: d.actionFee.toString() }, null, 2)}\n`);
}

export function loadDeployment(path = ACCOUNT_FILE): WritDeployment | null {
  if (!existsSync(path)) return null;
  const raw = JSON.parse(readFileSync(path, "utf-8"));
  return { ...raw, actionFee: BigInt(raw.actionFee) };
}
