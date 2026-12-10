// CIP-30 browser wallets (Eternl, Lace, Typhon, …). The SDK takes the CIP-30
// api as it is, and asks it to sign, so keys never leave the wallet.

import { bech32, hexToBytes } from "../lib/bech32";

export type Cip30Api = {
  getNetworkId(): Promise<number>;
  getChangeAddress(): Promise<string>;
  getUsedAddresses(): Promise<string[]>;
  getUtxos(): Promise<string[] | undefined>;
  getCollateral?(): Promise<string[] | undefined>;
  signTx(tx: string, partialSign?: boolean): Promise<string>;
  submitTx(tx: string): Promise<string>;
  getBalance(): Promise<string>;
};

type Cip30Entry = { name: string; icon: string; apiVersion?: string; enable(): Promise<Cip30Api> };

export type InstalledWallet = { id: string; name: string; icon: string };

export function installedWallets(): InstalledWallet[] {
  const c = (window as unknown as { cardano?: Record<string, Cip30Entry> }).cardano;
  if (!c) return [];
  return Object.entries(c)
    .filter(([, w]) => w && typeof w.enable === "function" && typeof w.name === "string")
    .map(([id, w]) => ({ id, name: w.name, icon: w.icon }))
    .filter((w, i, all) => all.findIndex((x) => x.name === w.name) === i);
}

export type ConnectedWallet = {
  id: string;
  name: string;
  icon: string;
  api: Cip30Api;
  address: string;
  /** Payment key hash: what grants and owners are keyed by. */
  keyHash: string;
};

/** A CIP-30 address (hex) to bech32, and its payment key hash. */
export function readAddress(hex: string): { address: string; keyHash: string | null } {
  const bytes = hexToBytes(hex);
  const header = bytes[0];
  const network = header & 0x0f;
  const type = header >> 4;
  const address = bech32(network === 1 ? "addr" : "addr_test", bytes);
  // Types 0, 2, 4 and 6 have a key as the payment part.
  const keyHash = type % 2 === 0 && type <= 6 ? hex.slice(2, 58) : null;
  return { address, keyHash };
}

export async function connectWallet(w: InstalledWallet): Promise<ConnectedWallet> {
  const c = (window as unknown as { cardano: Record<string, Cip30Entry> }).cardano;
  const api = await c[w.id].enable();
  const net = await api.getNetworkId();
  if (net !== 0) {
    throw new Error(`${w.name} is on mainnet. Switch it to preprod and connect again.`);
  }
  const hex = (await api.getUsedAddresses())[0] ?? (await api.getChangeAddress());
  const { address, keyHash } = readAddress(hex);
  if (!keyHash) throw new Error("This wallet's address isn't controlled by a key, so it can't sign for Writ.");
  return { ...w, api, address, keyHash };
}
