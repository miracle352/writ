import { useCallback, useEffect, useMemo, useState } from "react";
import type { Asset } from "@meshsdk/core";
import {
  type AccountView,
  chainTime,
  hasBundledBlueprint,
  launchAccountSettings,
  mintAccount,
  WritAccount,
} from "writ-off-chain";
import { ada, ago, short } from "../lib/format";
import { addressUrl, txUrl } from "../lib/deployment";
import { readTxs } from "../lib/koios";
import {
  accountId,
  deploymentToJson,
  loadAccounts,
  saveAccount,
  WRIT_ACTION_FEE,
  WRIT_FEE_ADDRESS,
  type SavedAccount,
} from "./accounts";
import { createProvider, describeProvider, loadProviderSettings, saveProviderSettings } from "./provider";
import { ImportDialog, SettingsDialog, WalletDialog } from "./dialogs";
import { AmountForm, GrantCard, GrantForm, writeGrant } from "./panels";
import { useTx, type TxState } from "./useTx";
import type { ConnectedWallet } from "./wallet";
import { Modal } from "./Modal";

const lovelace = (v: bigint): Asset[] => [{ unit: "lovelace", quantity: v.toString() }];
const LAST = "writ.lastAccount";

type Load = { status: "loading" | "ok" | "error"; forId?: string; view?: AccountView; error?: string };

export default function AppShell() {
  const [settings, setSettings] = useState(loadProviderSettings);
  const provider = useMemo(() => createProvider(settings), [settings]);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [accounts, setAccounts] = useState(loadAccounts);
  const [selected, setSelected] = useState<string>(() => {
    try {
      return localStorage.getItem(LAST) ?? "demo";
    } catch {
      return "demo";
    }
  });
  const [dialog, setDialog] = useState<"" | "settings" | "wallet" | "import" | "create" | "details">("");
  const blueprintReady = hasBundledBlueprint();

  const saved: SavedAccount = accounts.find((a) => a.id === selected) ?? accounts[0];

  // One account object for reading (no wallet needed); actions go through the
  // same account acting as the connected wallet, so connecting doesn't reload.
  const reader = useMemo(() => {
    if (!blueprintReady) return null;
    return new WritAccount({
      provider: provider as never,
      network: "preprod",
      wallet: {} as never,
      deployment: saved.deployment,
      proposeTtlMs: 120_000,
    });
  }, [provider, saved, blueprintReady]);
  const account = useMemo(() => (reader && wallet ? reader.as(wallet.api as never) : reader), [reader, wallet]);

  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [txs, setTxs] = useState<Array<{ hash: string; time: number }>>([]);

  const refresh = useCallback(() => {
    if (!reader) return;
    const forId = saved.id;
    setLoad((l) => ({ status: "loading", forId, view: l.forId === forId ? l.view : undefined }));
    reader
      .view()
      .then((view) => setLoad((l) => (l.forId === forId ? { status: "ok", forId, view } : l)))
      .catch((e) => setLoad((l) => (l.forId === forId ? { status: "error", forId, error: String(e?.message ?? e) } : l)));
    readTxs([reader.scripts.walletAddress, reader.scripts.settingsAddress])
      .then(setTxs)
      .catch(() => setTxs([]));
  }, [reader, saved.id]);

  useEffect(() => {
    setTxs([]);
    refresh();
  }, [refresh]);

  useEffect(() => {
    try {
      localStorage.setItem(LAST, saved.id);
    } catch {
      // Storage blocked.
    }
  }, [saved.id]);

  const { tx, run, note, clear } = useTx(provider, refresh);
  const busy = Boolean(tx && tx.stage !== "done" && tx.stage !== "error");

  // Never show one account's numbers under another's name.
  const view = load.forId === saved.id ? load.view : undefined;
  const isOwner = Boolean(wallet && view?.state.owners.includes(wallet.keyHash));
  const yourGrant = wallet ? view?.state.grants.find((g) => g.key === wallet.keyHash) : undefined;
  const ada0 = view?.balance.find((a) => a.unit === "lovelace")?.quantity ?? "0";
  const otherAssets = view?.balance.filter((a) => a.unit !== "lovelace") ?? [];

  /** Run an action, asking for a wallet first if none is connected. */
  const act = (fn: () => Promise<unknown>) => {
    if (!wallet) return setDialog("wallet");
    fn().catch(() => {
      // useTx already shows the error.
    });
  };

  const createAccount = (name: string) =>
    act(async () => {
      if (!wallet) return;
      const input = { provider: provider as never, network: "preprod" as const, wallet: wallet.api as never };
      const box: {
        partial?: Awaited<ReturnType<typeof launchAccountSettings>>["partial"];
        deployment?: Awaited<ReturnType<typeof mintAccount>>["deployment"];
      } = {};
      await run(
        "Create an account",
        async () => {
          const r = await launchAccountSettings({ ...input, applyDelay: 0, feeAddress: WRIT_FEE_ADDRESS, actionFee: WRIT_ACTION_FEE });
          box.partial = r.partial;
          return r.built;
        },
        "Step 1 of 2: set up the account's signer list",
      );
      // Give the wallet a moment to see its new UTxOs before picking the next seed.
      note("Create an account", "Step 2 of 2: waiting for your wallet to catch up");
      await new Promise((r) => setTimeout(r, 8000));
      await run(
        "Create an account",
        async () => {
          const r = await mintAccount({ ...input, partial: box.partial! });
          box.deployment = r.deployment;
          return r.built;
        },
        "Step 2 of 2: create the wallet with Writ installed",
      );
      const deployment = box.deployment!;
      const a: SavedAccount = { id: accountId(deployment), name: name || "My account", deployment };
      setAccounts(saveAccount(a));
      setSelected(a.id);
      setDialog("");
    });

  return (
    <div className="app">
      <header className="app-bar">
        <a className="app-mark" href="/">
          Writ
        </a>
        <label className="account-pick">
          <span className="sr-only">Account</span>
          <select
            value={saved.id}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "__new") setDialog("create");
              else if (v === "__import") setDialog("import");
              else setSelected(v);
            }}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value="__new">Create a new account…</option>
            <option value="__import">Open an account…</option>
          </select>
        </label>
        <div className="app-bar-right">
          <button className="bar-button" onClick={() => setDialog("settings")}>
            {describeProvider(settings)}
          </button>
          {wallet ? (
            <button className="bar-button is-wallet" onClick={() => setWallet(null)} title="Disconnect">
              {wallet.icon && <img src={wallet.icon} alt="" width={18} height={18} />}
              {short(wallet.address, 10, 4)}
            </button>
          ) : (
            <button className="bar-button is-primary" onClick={() => setDialog("wallet")}>
              Connect wallet
            </button>
          )}
        </div>
      </header>

      <main className="app-main">
        {!blueprintReady && (
          <p className="banner error">
            The validators aren't built yet, so the app can't work out account addresses. Run{" "}
            <code>just build</code> from the repo root, then start the site again.
          </p>
        )}

        <section className="summary">
          <div>
            <p className="summary-name">{saved.name}</p>
            <p className="summary-balance">
              {view ? ada(BigInt(ada0)) : "–"} <span>ADA</span>
            </p>
            {otherAssets.length > 0 && <p className="muted">and {otherAssets.length} other tokens</p>}
          </div>
          <div className="summary-side">
            <p className={`state ${view?.state.frozen ? "is-frozen" : ""}`}>
              {!view && load.status !== "error"
                ? "Reading the account…"
                : view
                  ? view.state.frozen
                    ? "Frozen: no grant can be used"
                    : "Open"
                  : "Not found"}
            </p>
            <p className="role">
              {!wallet
                ? "Connect a wallet to act on this account."
                : isOwner
                  ? "You own this account."
                  : yourGrant
                    ? "You hold a grant on this account."
                    : "You're viewing this account. Only its owner can change it."}
            </p>
            {saved.demo && wallet && !isOwner && !yourGrant && (
              <button className="btn-ink" onClick={() => setDialog("create")}>
                Create your own account
              </button>
            )}
          </div>
        </section>

        {load.status === "error" && (
          <p className="banner error">
            Couldn't read this account: {load.error}{" "}
            <button className="link-button" onClick={refresh}>
              Try again
            </button>
          </p>
        )}

        <div className="app-grid">
          <section className="panel">
            <h2>Grants</h2>
            {view && view.state.grants.length === 0 && (
              <p className="muted">No grants yet. {isOwner ? "Write the first one below." : ""}</p>
            )}
            {view?.state.grants.map(({ key, grant }) => (
              <GrantCard
                key={key}
                keyHash={key}
                grant={grant}
                isYou={wallet?.keyHash === key}
                canRevoke={isOwner}
                busy={busy}
                onRevoke={() => act(() => run("Revoke a grant", () => account!.revoke(key)))}
                onPull={(to, v) =>
                  act(() => run(`Pull ${ada(v)} ADA`, () => account!.pull(key, to, lovelace(v))))
                }
              />
            ))}

            {isOwner && wallet && (
              <div className="subpanel">
                <h3>Write a grant</h3>
                <GrantForm
                  wallet={wallet}
                  owners={view?.state.owners ?? []}
                  busy={busy || Boolean(view?.state.frozen)}
                  onSubmit={(req) =>
                    act(() => writeGrant(account!, req, run, note, () => chainTime(provider as never)))
                  }
                />
                {view?.state.frozen && <p className="muted small">Unfreeze the account to write grants.</p>}
              </div>
            )}
          </section>

          <aside className="side">
            {isOwner && (
              <section className="panel">
                <h2>Owner controls</h2>
                <p className="muted small">
                  {view?.state.frozen
                    ? "Every grant is stopped until you unfreeze."
                    : "Freezing stops every grant at once. You can still pay out."}
                </p>
                <button
                  className={view?.state.frozen ? "btn-ink" : "btn-seal"}
                  disabled={busy}
                  onClick={() =>
                    act(() =>
                      run(view?.state.frozen ? "Unfreeze the account" : "Freeze the account", () =>
                        account!.setFrozen(!view?.state.frozen),
                      ),
                    )
                  }
                >
                  {view?.state.frozen ? "Unfreeze the account" : "Freeze the account"}
                </button>
                <AmountForm
                  label="Pay out"
                  action="Pay"
                  withAddress
                  busy={busy}
                  onSubmit={(v, to) => act(() => run(`Pay ${ada(v)} ADA`, () => account!.ownerPay(to!, lovelace(v))))}
                />
              </section>
            )}

            <section className="panel">
              <h2>Add funds</h2>
              <p className="muted small">Anyone can top up the account from their wallet.</p>
              <AmountForm
                label="Amount"
                action="Add funds"
                busy={busy || !view}
                onSubmit={(v) => act(() => run(`Add ${ada(v)} ADA`, () => account!.deposit(lovelace(v))))}
              />
            </section>

            <section className="panel">
              <h2>Activity</h2>
              <ul className="activity">
                {txs.slice(0, 8).map((t) => (
                  <li key={t.hash}>
                    <a href={txUrl(t.hash)} target="_blank" rel="noreferrer">
                      <span className="hash">{t.hash.slice(0, 10)}</span>
                      <span className="muted">{ago(t.time)}</span>
                    </a>
                  </li>
                ))}
                {txs.length === 0 && <li className="muted small">No transactions found yet.</li>}
              </ul>
              {account && (
                <p className="small links-row">
                  <a href={addressUrl(account.scripts.walletAddress)} target="_blank" rel="noreferrer">
                    Wallet on Cardanoscan
                  </a>
                  <button className="link-button" onClick={() => setDialog("details")}>
                    Account details
                  </button>
                </p>
              )}
            </section>
          </aside>
        </div>
      </main>

      {tx && <TxPanel tx={tx} onClose={clear} />}

      {dialog === "settings" && (
        <SettingsDialog
          value={settings}
          onClose={() => setDialog("")}
          onSave={(s) => {
            saveProviderSettings(s);
            setSettings(s);
            setDialog("");
          }}
        />
      )}
      {dialog === "wallet" && (
        <WalletDialog
          onClose={() => setDialog("")}
          onConnected={(w) => {
            setWallet(w);
            setDialog("");
          }}
        />
      )}
      {dialog === "import" && (
        <ImportDialog
          onClose={() => setDialog("")}
          onImport={(a) => {
            setAccounts(saveAccount(a));
            setSelected(a.id);
            setDialog("");
          }}
        />
      )}
      {dialog === "create" && (
        <CreateDialog
          wallet={wallet}
          busy={busy}
          onConnect={() => setDialog("wallet")}
          onCreate={createAccount}
          onClose={() => setDialog("")}
        />
      )}
      {dialog === "details" && account && (
        <Modal title="Account details" onClose={() => setDialog("")}>
          <dl className="details">
            <dt>Wallet address</dt>
            <dd className="hash">{account.scripts.walletAddress}</dd>
            <dt>Writ script</dt>
            <dd className="hash">{account.scripts.writHash}</dd>
            <dt>Signers</dt>
            <dd className="hash">{view?.members.join(", ") ?? "–"}</dd>
          </dl>
          <p className="muted small">Anyone with these details can open the account here. They're public chain data.</p>
          <textarea className="field mono" rows={10} readOnly value={deploymentToJson(saved.deployment)} />
          <div className="modal-actions">
            <button
              className="btn-ink"
              onClick={() => navigator.clipboard?.writeText(deploymentToJson(saved.deployment))}
            >
              Copy details
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function CreateDialog({
  wallet,
  busy,
  onConnect,
  onCreate,
  onClose,
}: {
  wallet: ConnectedWallet | null;
  busy: boolean;
  onConnect: () => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  return (
    <Modal title="Create an account" onClose={onClose}>
      <p className="muted">
        Your wallet signs two transactions: one sets up the account's signer list, the next creates the
        wallet with Writ installed. You'll own it. It needs about 10 tADA, most of which stays locked in the
        account.
      </p>
      <input className="field" placeholder="Name, e.g. Subscriptions" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="modal-actions">
        {wallet ? (
          <button className="btn-ink" disabled={busy} onClick={() => onCreate(name.trim())}>
            Create account
          </button>
        ) : (
          <button className="btn-ink" onClick={onConnect}>
            Connect a wallet first
          </button>
        )}
      </div>
    </Modal>
  );
}

const STAGE_TEXT: Record<TxState["stage"], string> = {
  waiting: "Waiting for the chain. Nothing to sign yet.",
  building: "Building the transaction…",
  signing: "Check your wallet to sign.",
  submitting: "Sending it to the chain…",
  confirming: "Sent. Waiting for a block…",
  done: "Confirmed on preprod.",
  error: "Not sent.",
};

function TxPanel({ tx, onClose }: { tx: TxState; onClose: () => void }) {
  const finished = tx.stage === "done" || tx.stage === "error";
  return (
    <div className={`tx-panel is-${tx.stage}`} role="status" aria-live="polite">
      <div className="tx-panel-head">
        <strong>{tx.label}</strong>
        {finished && (
          <button className="icon-button" onClick={onClose} aria-label="Dismiss">
            ×
          </button>
        )}
      </div>
      {tx.step && <p className="tx-step">{tx.step}</p>}
      <p>{tx.stage === "error" ? tx.error : STAGE_TEXT[tx.stage]}</p>
      {tx.hash && (
        <a href={txUrl(tx.hash)} target="_blank" rel="noreferrer">
          View on Cardanoscan <span className="hash">{tx.hash.slice(0, 10)}</span>
        </a>
      )}
    </div>
  );
}
