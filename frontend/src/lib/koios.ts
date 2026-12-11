// Read the demo account from Koios. Keyless and browser-safe (Koios sends CORS
// headers), so the site works on any static host without a backend.

import { DEPLOYMENT, KOIOS_URL, NETWORK_ID } from "./deployment";
import { writStateFromWalletDatum, type WritState } from "./writState";

export type AccountSnapshot = {
  balance: bigint;
  /** Native tokens in the wallet (the NFT left out), by unit. */
  tokens: Array<{ unit: string; qty: bigint }>;
  state: WritState | null;
  txs: Array<{ hash: string; time: number }>;
  readAt: number;
};

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${KOIOS_URL}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`Koios answered ${res.status} for ${path}`);
  return res.json() as Promise<T>;
}

export async function readAccount(signal?: AbortSignal): Promise<AccountSnapshot> {
  const [info, txs] = await Promise.all([
    post<any[]>("address_info", { _addresses: [DEPLOYMENT.walletAddress] }, signal),
    post<any[]>("address_txs", { _addresses: [DEPLOYMENT.walletAddress, DEPLOYMENT.settingsAddress] }, signal),
  ]);
  const utxos: any[] = info[0]?.utxo_set ?? [];
  const walletUtxo = utxos.find((u) =>
    (u.asset_list ?? []).some((a: any) => a.policy_id === DEPLOYMENT.walletPolicy),
  );
  const state = walletUtxo?.inline_datum?.value
    ? writStateFromWalletDatum(walletUtxo.inline_datum.value, DEPLOYMENT.writHash, NETWORK_ID)
    : null;
  const seen = new Set<string>();
  const list = txs
    .filter((t) => !seen.has(t.tx_hash) && seen.add(t.tx_hash))
    .map((t) => ({ hash: t.tx_hash as string, time: Number(t.block_time) * 1000 }))
    .sort((a, b) => b.time - a.time);
  return {
    balance: BigInt(walletUtxo?.value ?? info[0]?.balance ?? 0),
    tokens: (walletUtxo?.asset_list ?? [])
      .filter((a: any) => a.policy_id !== DEPLOYMENT.walletPolicy)
      .map((a: any) => ({ unit: `${a.policy_id}${a.asset_name ?? ""}`, qty: BigInt(a.quantity) })),
    state,
    txs: list,
    readAt: Date.now(),
  };
}

/** Transactions touching any of these addresses, newest first. */
export async function readTxs(addresses: string[], signal?: AbortSignal) {
  const txs = await post<any[]>("address_txs", { _addresses: addresses }, signal);
  const seen = new Set<string>();
  return txs
    .filter((t) => !seen.has(t.tx_hash) && seen.add(t.tx_hash))
    .map((t) => ({ hash: t.tx_hash as string, time: Number(t.block_time) * 1000 }))
    .sort((a, b) => b.time - a.time);
}
