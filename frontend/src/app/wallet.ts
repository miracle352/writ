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

/** What the wallet is being asked right now, so the UI can say what it waits on. */
export type WalletWait = { wallet: string; method: string; state: "asking" | "slow" | "done" };
export const WALLET_EVENT = "writ-wallet";

const QUICK_CALL_LIMIT_MS = 60_000;
const SIGN_LIMIT_MS = 10 * 60_000;
const SLOW_AFTER_MS = 6_000;

/**
 * Wrap every CIP-30 call: report it to the page (so a slow wallet is visible),
 * and give up with a clear error instead of hanging forever. Signing waits on
 * the person, so it gets much longer.
 */
function watchApi(api: Cip30Api, walletName: string): Cip30Api {
  const emit = (method: string, state: WalletWait["state"]) =>
    window.dispatchEvent(new CustomEvent<WalletWait>(WALLET_EVENT, { detail: { wallet: walletName, method, state } }));
  const watched: Record<string, unknown> = {};
  const raw = api as unknown as Record<string, unknown>;
  // Some wallets put the methods on a prototype, so list the CIP-30 ones too.
  const names = new Set<string>([
    ...Object.keys(raw),
    "getNetworkId", "getUtxos", "getCollateral", "getBalance", "getUsedAddresses", "getUnusedAddresses",
    "getChangeAddress", "getRewardAddresses", "signTx", "signData", "submitTx", "getExtensions",
  ]);
  for (const key of names) {
    const fn = raw[key];
    if (fn === undefined) continue;
    if (typeof fn !== "function") {
      watched[key] = fn;
      continue;
    }
    watched[key] = (...args: unknown[]) => {
      const limit = key === "signTx" || key === "signData" ? SIGN_LIMIT_MS : QUICK_CALL_LIMIT_MS;
      const started = performance.now();
      emit(key, "asking");
      const slow = window.setTimeout(() => emit(key, "slow"), SLOW_AFTER_MS);
      return new Promise((resolve, reject) => {
        const give = window.setTimeout(() => {
          emit(key, "done");
          reject(
            new Error(
              `${walletName} didn't answer "${key}" within ${Math.round(limit / 1000)} s. Open ${walletName} from the browser toolbar, unlock it or finish any request waiting there, then try again.`,
            ),
          );
        }, limit);
        Promise.resolve()
          .then(() => (fn as (...a: unknown[]) => unknown).apply(api, args))
          .then(resolve, reject)
          .finally(() => {
            window.clearTimeout(slow);
            window.clearTimeout(give);
            emit(key, "done");
            console.debug(`[writ] ${walletName}.${key} answered in ${Math.round(performance.now() - started)} ms`);
          });
      });
    };
  }
  return watched as unknown as Cip30Api;
}

export async function connectWallet(w: InstalledWallet): Promise<ConnectedWallet> {
  const c = (window as unknown as { cardano: Record<string, Cip30Entry> }).cardano;
  const api = watchApi(await c[w.id].enable(), w.name);
  const net = await api.getNetworkId();
  if (net !== 0) {
    throw new Error(`${w.name} is on mainnet. Switch it to preprod and connect again.`);
  }
  const hex = (await api.getUsedAddresses())[0] ?? (await api.getChangeAddress());
  const { address, keyHash } = readAddress(hex);
  if (!keyHash) throw new Error("This wallet's address isn't controlled by a key, so it can't sign for Writ.");
  return { ...w, api, address, keyHash };
}
