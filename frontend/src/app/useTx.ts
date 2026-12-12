import { useCallback, useEffect, useState } from "react";
import { WALLET_EVENT, type WalletWait } from "./wallet";
import type { BuiltTx } from "@meshsdk/core";
import type { ChainProvider } from "./provider";

export type TxStage = "waiting" | "building" | "signing" | "submitting" | "confirming" | "done" | "error";
export type TxState = { label: string; step?: string; stage: TxStage; hash?: string; error?: string };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The wallet call that has been waiting a while, if any, for the progress panel. */
export function useSlowWallet(): WalletWait | null {
  const [slow, setSlow] = useState<WalletWait | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<WalletWait>).detail;
      if (d.state === "slow") setSlow(d);
      else if (d.state === "done") setSlow((s) => (s && s.method === d.method ? null : s));
    };
    window.addEventListener(WALLET_EVENT, on);
    return () => window.removeEventListener(WALLET_EVENT, on);
  }, []);
  return slow;
}

const WALLET_ASKS: Record<string, string> = {
  getUtxos: "for your coins",
  getChangeAddress: "for your address",
  getUsedAddresses: "for your address",
  getNetworkId: "which network it's on",
  getCollateral: "for collateral",
  signTx: "to sign",
  submitTx: "to send the transaction",
};

/** A sentence for a wallet that is taking long to answer. */
export function slowWalletText(w: WalletWait): string {
  const what = WALLET_ASKS[w.method] ?? `to answer ${w.method}`;
  if (w.method === "signTx") return `Waiting for you to sign in ${w.wallet}. If no window opened, click ${w.wallet} in the browser toolbar.`;
  return `Still waiting for ${w.wallet} ${what}. Click ${w.wallet} in the browser toolbar: unlock it, or finish the request waiting there.`;
}

/** Turn wallet and ledger errors into something a person can act on. */
export function explain(e: unknown): string {
  const any = e as { info?: string; message?: string; code?: number };
  const msg = String(any?.info ?? any?.message ?? e);
  if (/declin|reject|cancel|user/i.test(msg) && (any?.code === 2 || any?.code === -3 || /declin|reject/i.test(msg))) {
    return "You declined to sign, so nothing was sent.";
  }
  if (/insufficient|not enough|UTxO Balance Insufficient|InsufficientFunds/i.test(msg)) {
    return "Your wallet doesn't have enough tADA for this and its fees. Get some from the preprod faucet.";
  }
  const noAnswer = msg.match(/\S+ didn't answer "\w+" within \d+ s\..*$/);
  if (noAnswer) return noAnswer[0];
  if (/fetching the (protocol parameters|utxos?|tip)[^:]* failed|Failed to fetch|NetworkError|status code 5\d\d|429/i.test(msg)) {
    return "The chain provider didn't answer just now. Nothing was sent. Try again; if it keeps happening, pick another provider in Settings (top right).";
  }
  if (/INSUFFICIENT_COLLATERAL|cannot cover the collateral/i.test(msg)) {
    return "Your wallet has no plain-ADA funds free to use as collateral. Add a few tADA, or set collateral in your wallet's settings (Lace: Settings, Collateral), then try again.";
  }
  if (/BadInputs|Unknown transaction input|already spent/i.test(msg)) {
    return "Your wallet or the account changed while this was being built. Wait a few seconds and try again.";
  }
  if (/OutsideValidityInterval/i.test(msg)) return "The transaction's time window passed before it reached the chain. Try again.";
  if (/401|403|Unauthorized|forbidden/i.test(msg)) return "The chain provider refused the request. Check your key in Settings.";
  return msg.length > 280 ? `${msg.slice(0, 280)}…` : msg;
}

export async function waitConfirmed(provider: ChainProvider, hash: string, timeoutMs = 240_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const info = await provider.fetchTxInfo(hash);
      if (info) return;
    } catch {
      // Not indexed yet.
    }
    await wait(4000);
  }
  throw new Error("The transaction was sent but hasn't shown up on chain after 4 minutes. Check it on Cardanoscan.");
}

export function useTx(provider: ChainProvider, onConfirmed: () => void) {
  const [tx, setTx] = useState<TxState | null>(null);

  /** Build, sign with the connected wallet, submit, and wait for the chain. */
  const run = useCallback(
    async (label: string, build: () => Promise<BuiltTx>, step?: string): Promise<string> => {
      try {
        setTx({ label, step, stage: "building" });
        const built = await build();
        setTx({ label, step, stage: "signing" });
        await built.sign();
        setTx({ label, step, stage: "submitting" });
        await built.submit();
        const hash = built.txHash;
        setTx({ label, step, stage: "confirming", hash });
        await waitConfirmed(provider, hash);
        setTx({ label, step, stage: "done", hash });
        onConfirmed();
        return hash;
      } catch (e) {
        setTx((t) => ({ label, step, stage: "error", hash: t?.hash, error: explain(e) }));
        throw e;
      }
    },
    [provider, onConfirmed],
  );

  const note = useCallback((label: string, step: string) => setTx({ label, step, stage: "waiting" }), []);

  return { tx, run, note, clear: () => setTx(null) };
}
