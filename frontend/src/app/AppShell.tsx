import { useCallback, useEffect, useMemo, useState } from "react";
import KeeperPulse from "../components/KeeperPulse";
import type { Asset } from "@meshsdk/core";
import {
  type AccountView,
  chainTime,
  hasBundledBlueprint,
  mintTestDollars,
  TEST_DOLLAR_UNIT,
  WritAccount,
} from "writ-off-chain";
import { ada, ago, short } from "../lib/format";
import { fmt, listAmounts, ticker, unitOf } from "../lib/assets";
import { addressUrl, txLabel, txUrl } from "../lib/deployment";
import { readTxs } from "../lib/koios";
import {
  accountId,
  deploymentToJson,
  forgetAccount,
  loadAccounts,
  saveAccount,
  type SavedAccount,
} from "./accounts";
import { createProvider, describeProvider } from "./provider";
import { useProviderSettings } from "./useProvider";
import { ImportDialog, SettingsDialog, WalletDialog } from "./dialogs";
import { AmountForm, GrantCard, GrantForm, writeGrant } from "./panels";
import { slowWalletText, useSlowWallet, useTx, type TxState } from "./useTx";
import type { ConnectedWallet } from "./wallet";
import { Modal } from "./Modal";
import { AccountMenu } from "./AccountMenu";
import { createAccountFlow } from "./flows";

const lovelace = (v: bigint): Asset[] => [{ unit: "lovelace", quantity: v.toString() }];
const LAST = "writ.lastAccount";

type Load = { status: "loading" | "ok" | "error"; forId?: string; view?: AccountView; error?: string };

export default function AppShell() {
  const [settings, setSettings] = useProviderSettings();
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
  const [confirmClose, setConfirmClose] = useState(false);
  const otherAssets = view?.balance.filter((a) => a.unit !== "lovelace") ?? [];
  /** What the owner can pay out: ADA and every token the account holds. */
  const units = ["lovelace", ...otherAssets.map((a) => a.unit)];
  const facts = (() => {
    const allowed = new Map<string, bigint>();
    const spent = new Map<string, bigint>();
    const now = Date.now();
    for (const { grant } of view?.state.grants ?? []) {
      grant.limits.forEach((l, i) => {
        const u = unitOf(l);
        allowed.set(u, (allowed.get(u) ?? 0n) + l.amount);
        spent.set(u, (spent.get(u) ?? 0n) + (grant.periodEnd > now ? (grant.spent[i] ?? 0n) : 0n));
      });
    }
    const list = (m: Map<string, bigint>) =>
      m.size === 0 ? "0 ADA" : listAmounts([...m].map(([unit, qty]) => ({ unit, qty })));
    return { allowed: list(allowed), spent: list(spent) };
  })();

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
      const deployment = await createAccountFlow({ provider, wallet, run, note, label: "Create an account" });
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
        <AccountMenu
          accounts={accounts}
          current={saved}
          onPick={setSelected}
          onCreate={() => setDialog("create")}
          onOpen={() => setDialog("import")}
        />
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
        <KeeperPulse />
        {!blueprintReady && (
          <p className="banner error">
            The validators aren't built yet, so the app can't work out account addresses. Run{" "}
            <code>just build</code> from the repo root, then start the site again.
          </p>
        )}

        <section className="summary">
          <div className="summary-main">
            <p className="summary-name">{saved.name}</p>
            <p className="summary-balance">
              {view ? ada(BigInt(ada0)) : "–"} <span>ADA</span>
            </p>
            {otherAssets.length > 0 && (
              <p className="summary-tokens">
                and {listAmounts(otherAssets.map((a) => ({ unit: a.unit, qty: BigInt(a.quantity) })))}
              </p>
            )}
          </div>
          <div className="summary-status">
            <span
              className={`status-chip ${!view ? "is-wait" : view.state.frozen ? "is-frozen" : "is-open"}`}
              role="status"
            >
              {!view && load.status !== "error"
                ? "Reading the account"
                : view
                  ? view.state.frozen
                    ? "Frozen"
                    : "Open"
                  : "Not found"}
            </span>
            <p className="role">
              {!wallet
                ? "Connect a wallet to act on this account."
                : isOwner
                  ? "You own this account."
                  : yourGrant
                    ? "You hold a grant on this account."
                    : "You're viewing this account. Only its owner can change it."}
            </p>
          </div>
          <dl className="facts">
            <div>
              <dt>Grants</dt>
              <dd>{view ? view.state.grants.length : "–"}</dd>
            </div>
            <div>
              <dt>Allowed per period</dt>
              <dd>{view ? facts.allowed : "–"}</dd>
            </div>
            <div>
              <dt>Spent this period</dt>
              <dd>{view ? facts.spent : "–"}</dd>
            </div>
            <div>
              <dt>Signers</dt>
              <dd>{view ? view.members.length : "–"}</dd>
            </div>
            <div>
              <dt>Fee per pull</dt>
              <dd>{ada(saved.deployment.actionFee)} ADA</dd>
            </div>
          </dl>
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
            {view?.state.grants.map(({ key, grant }, i) => (
              <GrantCard
                key={key}
                n={i + 1}
                frozen={view.state.frozen}
                keyHash={key}
                grant={grant}
                isYou={wallet?.keyHash === key}
                canRevoke={isOwner}
                busy={busy}
                onRevoke={() => act(() => run("Revoke a grant", () => account!.revoke(key)))}
                onPull={(to, amount, label) => act(() => run(label, () => account!.pull(key, to, amount)))}
              />
            ))}

            {!isOwner && !yourGrant && (
              <div className="invite">
                <h3>Try it with your own wallet</h3>
                <ol>
                  <li className={wallet ? "is-done" : ""}>
                    <span>
                      <strong>Connect</strong> a preprod wallet such as Eternl or Lace, with some test ADA.
                    </span>
                  </li>
                  <li>
                    <span>
                      <strong>Create an account.</strong> Two signatures, and you're its owner.
                    </span>
                  </li>
                  <li>
                    <span>
                      <strong>Write a grant</strong> to another key: a second account in your wallet, a friend, or a
                      shop.
                    </span>
                  </li>
                </ol>
                <div className="invite-actions">
                  {!wallet && (
                    <button className="btn-ink" onClick={() => setDialog("wallet")}>
                      Connect wallet
                    </button>
                  )}
                  <button className={wallet ? "btn-ink" : "btn-line"} onClick={() => setDialog("create")}>
                    Create an account
                  </button>
                  <a className="btn-line" href="/pay">
                    Make a subscription link
                  </a>
                </div>
              </div>
            )}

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
                  units={units}
                  onSubmit={(v, to, unit) =>
                    act(() => run(`Pay ${fmt(v, unit)} ${ticker(unit)}`, () => account!.ownerPay(to!, [{ unit, quantity: v.toString() }])))
                  }
                />
              </section>
            )}

            {isOwner && view && !saved.demo && (
              <section className="panel">
                <h2>Close the account</h2>
                <p className="muted small">
                  One transaction ends every grant and sends everything back to your wallet: the funds and every
                  deposit. It can't be undone.
                </p>
                {confirmClose ? (
                  <div className="actions-row">
                    <button
                      className="btn-seal"
                      disabled={busy}
                      onClick={() =>
                        act(async () => {
                          await run("Close the account", () => account!.close());
                          setConfirmClose(false);
                          setAccounts(forgetAccount(saved.id));
                          setSelected("demo");
                        })
                      }
                    >
                      Yes, close it for good
                    </button>
                    <button className="btn-line" disabled={busy} onClick={() => setConfirmClose(false)}>
                      Keep it
                    </button>
                  </div>
                ) : (
                  <button className="btn-line" disabled={busy} onClick={() => setConfirmClose(true)}>
                    Close the account
                  </button>
                )}
              </section>
            )}

            {isOwner && view && (
              <section className="panel">
                <h2>Cheaper pulls</h2>
                {view.refs.wallet && view.refs.writ ? (
                  <>
                    <p className="muted small">
                      The account's scripts are on chain, so a pull is about 1.3 KB and 0.5 ADA in network fees instead of
                      12.5 KB and 0.8 ADA. Taking the deposit back makes pulls carry the scripts again.
                    </p>
                    <button
                      className="btn-line"
                      disabled={busy}
                      onClick={() =>
                        act(() =>
                          run("Take back the script deposit", async () => {
                            const built = await account!.reclaimReferenceScripts();
                            if (!built) throw new Error("There is no script deposit to take back.");
                            return built;
                          }),
                        )
                      }
                    >
                      Take back the deposit
                    </button>
                  </>
                ) : (
                  <>
                    <p className="muted small">
                      Each pull now carries 11 KB of scripts. Put them on chain once, for a deposit of about 51 ADA that
                      you can take back, and every pull gets about 90% smaller and 40% cheaper.
                    </p>
                    <button
                      className="btn-ink"
                      disabled={busy}
                      onClick={() =>
                        act(() =>
                          run("Put the scripts on chain", async () => {
                            const built = await account!.publishReferenceScripts();
                            if (!built) throw new Error("The scripts are already on chain.");
                            return built;
                          }),
                        )
                      }
                    >
                      Put the scripts on chain
                    </button>
                  </>
                )}
              </section>
            )}

            <section className="panel">
              <h2>Add funds</h2>
              <p className="muted small">Anyone can top up the account from their wallet.</p>
              <AmountForm
                label="Amount"
                action="Add funds"
                busy={busy || !view}
                units={["lovelace", TEST_DOLLAR_UNIT]}
                onSubmit={(v, _to, unit) =>
                  act(() => run(`Add ${fmt(v, unit)} ${ticker(unit)}`, () => account!.deposit([{ unit, quantity: v.toString() }])))
                }
              />
              {wallet && (
                <p className="muted small">
                  tUSD is a preprod test dollar anyone can mint, standing in for a stablecoin.{" "}
                  <button
                    className="link-button"
                    disabled={busy}
                    onClick={() =>
                      act(() =>
                        run("Get 100 tUSD", () =>
                          mintTestDollars({ provider: provider as never, network: "preprod", wallet: wallet.api as never }, 100_000_000n),
                        ),
                      )
                    }
                  >
                    Get 100 tUSD
                  </button>
                </p>
              )}
            </section>

            <section className="panel">
              <h2>Activity</h2>
              <ul className="activity">
                {txs.slice(0, 8).map((t) => (
                  <li key={t.hash}>
                    <a href={txUrl(t.hash)} target="_blank" rel="noreferrer">
                      <span className="act-label">{txLabel(t.hash)}</span>
                      <span className="act-meta">
                        <span className="hash">{t.hash.slice(0, 8)}</span>
                        <span>{ago(t.time)}</span>
                      </span>
                    </a>
                  </li>
                ))}
                {txs.length === 0 && <li className="muted small">No transactions found yet.</li>}
              </ul>
              {account && (
                <p className="links-row">
                  <a className="chip" href={addressUrl(account.scripts.walletAddress)} target="_blank" rel="noreferrer">
                    Wallet on Cardanoscan
                  </a>
                  <button className="chip" onClick={() => setDialog("details")}>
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
  const slow = useSlowWallet();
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
      {slow && !finished && <p className="tx-wait">{slowWalletText(slow)}</p>}
      <p>{tx.stage === "error" ? tx.error : STAGE_TEXT[tx.stage]}</p>
      {tx.hash && (
        <a className="chip on-dark" href={txUrl(tx.hash)} target="_blank" rel="noreferrer">
          View on Cardanoscan <span className="hash">{tx.hash.slice(0, 8)}</span>
        </a>
      )}
    </div>
  );
}
