// Writ accounts this browser knows about. An account is fully described by its
// deployment (public chain data), so it can be shared as a small JSON file.

import type { WritDeployment } from "writ-off-chain";

export type SavedAccount = { id: string; name: string; deployment: WritDeployment; demo?: boolean };

type Stored = { id: string; name: string; deployment: Omit<WritDeployment, "actionFee"> & { actionFee: string } };

const STORE = "writ.accounts";

/** Where every account's per-pull fee goes: Writ's own address. */
export const WRIT_FEE_ADDRESS =
  "addr_test1qrrn8nydpd4mneqklmhm8czywjr98yca660q3992ztzcjhk59r09l42rtr6n9mqpgqp83uldg89puk6pvc6nnsapllzs20vljx";
export const WRIT_ACTION_FEE = 1_000_000n;

export const DEMO_ACCOUNT: SavedAccount = {
  id: "demo",
  name: "Demo account",
  demo: true,
  deployment: {
    settingsSeed: { txHash: "d7badda1eda7ae6b4cd27298bb65dc55550136430b9d9064b25753439258eac6", outputIndex: 0 },
    walletSeed: { txHash: "bd7701667ef19754858afe0220f15de049fa1d7d0b64abf5a9b5bb148c2acef2", outputIndex: 1 },
    owner: "c733cc8d0b6bb9e416feefb3e044748653931dd69e0894aa12c5895e",
    applyDelay: 0,
    feeAddress: WRIT_FEE_ADDRESS,
    actionFee: WRIT_ACTION_FEE,
  },
};

export function deploymentToJson(d: WritDeployment): string {
  return JSON.stringify({ ...d, actionFee: d.actionFee.toString() }, null, 2);
}

export function deploymentFromJson(text: string): WritDeployment {
  const j = JSON.parse(text);
  const seed = (s: any) => {
    if (typeof s?.txHash !== "string" || !/^[0-9a-f]{64}$/.test(s.txHash) || !Number.isInteger(s.outputIndex)) {
      throw new Error("A seed must have a 64-character txHash and an outputIndex");
    }
    return { txHash: s.txHash, outputIndex: s.outputIndex };
  };
  if (typeof j?.owner !== "string" || !/^[0-9a-f]{56}$/.test(j.owner)) throw new Error("owner must be a 56-character key hash");
  if (typeof j.feeAddress !== "string") throw new Error("feeAddress is missing");
  if (j.admin !== undefined && (typeof j.admin !== "string" || !/^[0-9a-f]{56}$/.test(j.admin))) {
    throw new Error("admin must be a 56-character key hash");
  }
  return {
    settingsSeed: seed(j.settingsSeed),
    walletSeed: seed(j.walletSeed),
    owner: j.owner,
    applyDelay: Number(j.applyDelay ?? 0),
    feeAddress: j.feeAddress,
    actionFee: BigInt(j.actionFee ?? 0),
    ...(j.admin !== undefined ? { admin: j.admin as string } : {}),
  };
}

export function loadAccounts(): SavedAccount[] {
  let saved: SavedAccount[] = [];
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) {
      saved = (JSON.parse(raw) as Stored[]).map((s) => ({
        id: s.id,
        name: s.name,
        deployment: { ...s.deployment, actionFee: BigInt(s.deployment.actionFee) },
      }));
    }
  } catch {
    saved = [];
  }
  return [DEMO_ACCOUNT, ...saved];
}

export function saveAccount(a: SavedAccount): SavedAccount[] {
  const list = loadAccounts().filter((x) => !x.demo && x.id !== a.id);
  list.push(a);
  try {
    const stored: Stored[] = list.map((x) => ({
      id: x.id,
      name: x.name,
      deployment: { ...x.deployment, actionFee: x.deployment.actionFee.toString() },
    }));
    localStorage.setItem(STORE, JSON.stringify(stored));
  } catch {
    // Storage blocked: the account is still open in this tab.
  }
  return [DEMO_ACCOUNT, ...list];
}

/** Forget an account in this browser (after closing it). */
export function forgetAccount(id: string): SavedAccount[] {
  const list = loadAccounts().filter((x) => !x.demo && x.id !== id);
  try {
    const stored: Stored[] = list.map((x) => ({
      id: x.id,
      name: x.name,
      deployment: { ...x.deployment, actionFee: x.deployment.actionFee.toString() },
    }));
    localStorage.setItem(STORE, JSON.stringify(stored));
  } catch {
    // Storage blocked: nothing was saved anyway.
  }
  return [DEMO_ACCOUNT, ...list];
}

export const accountId = (d: WritDeployment) => `${d.walletSeed.txHash.slice(0, 10)}-${d.walletSeed.outputIndex}`;
