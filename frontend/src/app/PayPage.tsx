// "Subscribe with Writ": a merchant shares a link; the customer approves a
// grant to the merchant's key in one screen.
//
//   /pay                         link builder for merchants
//   /pay?to=addr&ada=6&every=30  checkout for customers (or usd=5: tUSD,
//                                the preprod test dollar)
//        &name=Acme&months=12&return=https://acme.example/done

import { useMemo, useState } from "react";
import { deserializeAddress } from "@meshsdk/core";
import { hasBundledBlueprint, mintTestDollars, TEST_DOLLAR_UNIT, WritAccount, type GrantTerms } from "writ-off-chain";
import { fmt, parse, ticker } from "../lib/assets";
import { ada, date, parseAda, short } from "../lib/format";
import { txUrl } from "../lib/deployment";
import { Seal } from "../components/Seal";
import { accountId, deploymentToJson, loadAccounts, saveAccount, type SavedAccount } from "./accounts";
import { ACCOUNT_RESERVE, createAccountFlow } from "./flows";
import { createProvider, describeProvider } from "./provider";
import { useProviderSettings } from "./useProvider";
import { SettingsDialog, WalletDialog } from "./dialogs";
import { limitOf, writeGrant } from "./panels";
import { slowWalletText, useSlowWallet, useTx, type TxState } from "./useTx";
import type { ConnectedWallet } from "./wallet";
import { chainTime } from "writ-off-chain";

const DAY = 86_400_000;

type Request = {
  to: string;
  key: string;
  /** "lovelace", or the tUSD unit. */
  unit: string;
  /** Most the merchant may take per period, in base units of `unit`. */
  amount: bigint;
  everyDays: number;
  months: number;
  name: string;
  returnUrl: string | null;
};

/** Read and check the link. Everything in it comes from whoever made the link. */
function readRequest(q: URLSearchParams): Request | { error: string } | null {
  const to = q.get("to")?.trim();
  if (!to) return null;
  let key: string | undefined;
  try {
    if (!to.startsWith("addr_test1")) throw new Error();
    key = deserializeAddress(to).pubKeyHash;
  } catch {
    return { error: "The link's address isn't a valid preprod address." };
  }
  if (!key) return { error: "The link's address belongs to a script, so it can't receive a grant." };
  const unit = q.get("usd") !== null ? TEST_DOLLAR_UNIT : "lovelace";
  let amount: bigint;
  try {
    amount = parse(q.get(unit === "lovelace" ? "ada" : "usd") ?? "", unit);
  } catch {
    return { error: "The link doesn't say a valid amount." };
  }
  const everyDays = Number(q.get("every") ?? "30");
  if (!Number.isInteger(everyDays) || everyDays < 1 || everyDays > 366) return { error: "The link's period isn't valid." };
  const months = Number(q.get("months") ?? "12");
  if (!Number.isInteger(months) || months < 1 || months > 60) return { error: "The link's duration isn't valid." };
  const name = (q.get("name") ?? "").trim().slice(0, 60) || short(to, 12, 6);
  let returnUrl: string | null = null;
  const r = q.get("return");
  if (r) {
    try {
      const u = new URL(r);
      if (u.protocol === "https:" || u.hostname === "localhost") returnUrl = u.toString();
    } catch {
      returnUrl = null;
    }
  }
  return { to, key, unit, amount, everyDays, months, name, returnUrl };
}

export default function PayPage() {
  const req = useMemo(() => readRequest(new URLSearchParams(window.location.search)), []);
  return (
    <div className="pay">
      <header className="pay-bar">
        <a className="app-mark" href="/">
          Writ
        </a>
        <a className="chip on-dark" href="/app">
          Open the app
        </a>
      </header>
      {req === null ? <LinkBuilder /> : "error" in req ? <BadLink message={req.error} /> : <Checkout req={req} />}
    </div>
  );
}

function BadLink({ message }: { message: string }) {
  return (
    <main className="pay-main">
      <h1 className="pay-title">This subscription link doesn't work.</h1>
      <p className="muted">{message} Ask whoever sent it for a new one.</p>
    </main>
  );
}

/* ---------------------------------------------------------------- Checkout */

function Checkout({ req }: { req: Request }) {
  const [settings, setSettings] = useProviderSettings();
  const provider = useMemo(() => createProvider(settings), [settings]);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [dialog, setDialog] = useState<"" | "wallet" | "settings">("");
  const [choice, setChoice] = useState<string>("new");
  const [fund, setFund] = useState(fmt(req.amount * 3n, req.unit).replace(/,/g, ""));
  const isUsd = req.unit !== "lovelace";
  const cur = ticker(req.unit);
  const price = `${fmt(req.amount, req.unit)} ${cur}`;
  const [error, setError] = useState("");
  const [done, setDone] = useState<(SavedAccount & { writHash: string }) | null>(null);
  const { tx, run, note, clear } = useTx(provider, () => {});
  const busy = Boolean(tx && tx.stage !== "done" && tx.stage !== "error");

  const validUntil = useMemo(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + req.months);
    return d.getTime();
  }, [req.months]);

  const owned = wallet ? loadAccounts().filter((a) => !a.demo && a.deployment.owner === wallet.keyHash) : [];
  const terms: GrantTerms = {
    recipients: [req.to],
    limits: [limitOf(req.unit, req.amount)],
    period: req.everyDays * DAY,
    validUntil,
  };

  const approve = async () => {
    if (!wallet) return setDialog("wallet");
    setError("");
    let funding: bigint;
    try {
      funding = parse(fund, req.unit);
    } catch (e) {
      return setError((e as Error).message);
    }
    if (wallet.keyHash === req.key) {
      return setError("This link pays your own wallet. Connect the wallet you want to pay from.");
    }
    const label = `Subscribe to ${req.name}`;
    try {
      let saved: SavedAccount;
      if (choice === "new") {
        const deployment = await createAccountFlow({
          provider,
          wallet,
          run,
          note,
          label,
          grants: [{ key: req.key, terms }],
          lovelace: isUsd ? ACCOUNT_RESERVE : funding + ACCOUNT_RESERVE,
          assets: isUsd ? [{ unit: req.unit, quantity: funding.toString() }] : undefined,
        });
        saved = { id: accountId(deployment), name: "My Writ account", deployment };
        saveAccount(saved);
      } else {
        saved = owned.find((a) => a.id === choice)!;
        const account = new WritAccount({
          provider: provider as never,
          network: "preprod",
          wallet: wallet.api as never,
          deployment: saved.deployment,
          proposeTtlMs: 120_000,
        });
        await writeGrant(
          account,
          { key: req.key, recipients: [req.to], unit: req.unit, amount: req.amount, periodDays: req.everyDays, validUntil },
          run,
          note,
          () => chainTime(provider as never),
        );
        await run(
          label,
          () => account.deposit([{ unit: req.unit, quantity: funding.toString() }]),
          `Last step: add ${fmt(funding, req.unit)} ${cur}`,
        );
      }
      const scripts = new WritAccount({
        provider: provider as never,
        network: "preprod",
        wallet: {} as never,
        deployment: saved.deployment,
      }).scripts;
      setDone({ ...saved, writHash: scripts.writHash });
    } catch {
      // The progress panel shows what went wrong.
    }
  };

  const returnHref =
    done && req.returnUrl
      ? (() => {
          const u = new URL(req.returnUrl);
          u.searchParams.set("writ_account", deploymentToJson(done.deployment).replace(/\s+/g, ""));
          return u.toString();
        })()
      : null;

  return (
    <main className="pay-main">
      <p className="pay-kicker">A subscription request</p>
      <article className={`writ pay-writ ${done ? "is-filled is-sealed" : "is-filled"}`}>
        <header className="writ-head">
          <span>Writ for {req.name}</span>
          <span>Cardano preprod</span>
        </header>
        <p className="writ-body">
          This writ lets <strong>{req.name}</strong> take up to{" "}
          <span className="blank">
            <span className="blank-ink">{price}</span>
          </span>{" "}
          every{" "}
          <span className="blank">
            <span className="blank-ink">{req.everyDays} days</span>
          </span>
          , only to{" "}
          <span className="blank">
            <span className="blank-ink">{short(req.to, 12, 6)}</span>
          </span>
          , until{" "}
          <span className="nowrap">
            <span className="blank">
              <span className="blank-ink">{date(validUntil)}</span>
            </span>
            .
          </span>{" "}
          You can freeze or revoke it at any time.
        </p>
        <footer className="writ-foot">
          <p className="pay-fine">
            The name “{req.name}” comes from the link and isn't verified. Payments can only go to{" "}
            <span className="hash">{req.to}</span>.
          </p>
          {done && <Seal hash={done.writHash} />}
        </footer>
      </article>

      {done ? (
        <section className="pay-panel">
          <h1 className="pay-title">Approved.</h1>
          <p>
            {req.name} can now take up to {price} every {req.everyDays} days from your Writ account. Nothing
            else can leave it without your signature.
          </p>
          <div className="actions-row">
            {returnHref && (
              <a className="btn-ink" href={returnHref}>
                Back to {req.name}
              </a>
            )}
            <a className={returnHref ? "btn-line" : "btn-ink"} href="/app">
              Manage it in the app
            </a>
          </div>
        </section>
      ) : (
        <section className="pay-panel">
          {!hasBundledBlueprint() && (
            <p className="banner error">The validators aren't built, so this page can't create transactions yet.</p>
          )}
          {!wallet ? (
            <>
              <p>Connect a preprod wallet to approve. You'll sign in your wallet; your keys stay there.</p>
              <button className="btn-ink" onClick={() => setDialog("wallet")}>
                Connect wallet
              </button>
            </>
          ) : (
            <>
              <fieldset className="choices">
                <legend className="pay-legend">Pay from</legend>
                <label className={choice === "new" ? "is-on" : ""}>
                  <input type="radio" name="acct" checked={choice === "new"} onChange={() => setChoice("new")} />
                  <span>
                    <strong>A new Writ account</strong>
                    <span>Two signatures, no waiting. About 8 tADA stays locked to keep the account open, on top of what you add.</span>
                  </span>
                </label>
                {owned.map((a) => (
                  <label key={a.id} className={choice === a.id ? "is-on" : ""}>
                    <input type="radio" name="acct" checked={choice === a.id} onChange={() => setChoice(a.id)} />
                    <span>
                      <strong>{a.name}</strong>
                      <span>An account you already own. Adding a new key takes about two minutes on chain.</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label className="pay-fund">
                <span>Add to the account now</span>
                <span className="pay-fund-row">
                  <input className="field num" inputMode="decimal" value={fund} onChange={(e) => setFund(e.target.value)} />
                  {cur}
                </span>
                <span className="muted small">
                  {req.name} can only take what's in the account, and never more than {price} per period.
                </span>
              </label>
              {isUsd && (
                <p className="muted small">
                  tUSD is a test dollar for preprod that anyone can mint. It stands in for a stablecoin like USDM.{" "}
                  <button
                    className="link-button"
                    disabled={busy}
                    onClick={() =>
                      run("Get 100 tUSD", () =>
                        mintTestDollars(
                          { provider: provider as never, network: "preprod", wallet: wallet.api as never },
                          100_000_000n,
                        ),
                      ).catch(() => {})
                    }
                  >
                    Get 100 tUSD
                  </button>
                </p>
              )}
              {error && <p className="error">{error}</p>}
              <button className="btn-ink btn-big" disabled={busy || !hasBundledBlueprint()} onClick={approve}>
                Approve and add funds
              </button>
            </>
          )}
          <p className="muted small pay-provider">
            Using {describeProvider(settings)}.{" "}
            <button className="link-button" onClick={() => setDialog("settings")}>
              Change
            </button>
          </p>
        </section>
      )}

      {tx && <TxToast tx={tx} onClose={clear} />}
      {dialog === "wallet" && (
        <WalletDialog
          onClose={() => setDialog("")}
          onConnected={(w) => {
            setWallet(w);
            setDialog("");
            const mine = loadAccounts().filter((a) => !a.demo && a.deployment.owner === w.keyHash);
            setChoice(mine[0]?.id ?? "new");
          }}
        />
      )}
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
    </main>
  );
}

function TxToast({ tx, onClose }: { tx: TxState; onClose: () => void }) {
  const text: Record<TxState["stage"], string> = {
    waiting: "Waiting for the chain. Nothing to sign yet.",
    building: "Building the transaction…",
    signing: "Check your wallet to sign.",
    submitting: "Sending it to the chain…",
    confirming: "Sent. Waiting for a block…",
    done: "Confirmed on preprod.",
    error: "Not sent.",
  };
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
      <p>{tx.stage === "error" ? tx.error : text[tx.stage]}</p>
      {tx.hash && (
        <a className="chip on-dark" href={txUrl(tx.hash)} target="_blank" rel="noreferrer">
          View on Cardanoscan <span className="hash">{tx.hash.slice(0, 8)}</span>
        </a>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ Link builder */

/** A server-side check that gates content on an active grant, for the merchant's key. */
function gateExample(merchantKey: string): string {
  return `// npm install writ-off-chain @meshsdk/core
import { KoiosProvider } from "@meshsdk/core";
import { isSubscribed } from "writ-off-chain";

const provider = new KoiosProvider("preprod");
const MERCHANT_KEY = "${merchantKey}";

// writ_account: the JSON your return URL received, saved with the customer
export async function canRead(writAccount) {
  const a = JSON.parse(writAccount);
  const account = { ...a, actionFee: BigInt(a.actionFee) };
  const sub = await isSubscribed({ provider, network: "preprod", account, merchantKey: MERCHANT_KEY });
  return sub.active; // also: sub.remaining, sub.periodEndsAt, sub.validUntil
}`;
}

function LinkBuilder() {
  const [name, setName] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("6");
  const [currency, setCurrency] = useState<"ada" | "usd">("ada");
  const [every, setEvery] = useState("30");
  const [months, setMonths] = useState("12");
  const [returnUrl, setReturnUrl] = useState("");
  const [copied, setCopied] = useState("");

  const q = new URLSearchParams();
  if (to.trim()) q.set("to", to.trim());
  if (amount.trim()) q.set(currency, amount.trim());
  q.set("every", every.trim() || "30");
  q.set("months", months.trim() || "12");
  if (name.trim()) q.set("name", name.trim());
  if (returnUrl.trim()) q.set("return", returnUrl.trim());
  const check = readRequest(q);
  const ok = check && !("error" in check);
  const link = `${window.location.origin}/pay?${q.toString()}`;
  const button = `<a href="${link.replace(/&/g, "&amp;")}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#0f1a2e;color:#f4f5f2;font:600 15px system-ui,sans-serif;text-decoration:none">Subscribe with Writ</a>`;
  const plainLink = `<a href="${link.replace(/&/g, "&amp;")}">Subscribe with Writ</a>`;
  const server = gateExample(ok ? (check as Request).key : "<your key hash>");
  const copy = (what: string, text: string) =>
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(""), 1400);
    });

  return (
    <main className="pay-main">
      <h1 className="pay-title">Take recurring payments on Cardano.</h1>
      <p className="muted pay-lede">
        Fill this in and share the link. Your customer approves once; after that you pull up to the amount each period,
        and they can freeze or cancel from their side. Funds never sit with you or with Writ.
      </p>
      <div className="builder">
        <label>
          <span>Your name, as customers will see it</span>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Streaming" />
        </label>
        <label>
          <span>Your address, where payments go (your wallet's key pulls them)</span>
          <input className="field mono" value={to} onChange={(e) => setTo(e.target.value)} placeholder="addr_test1…" />
        </label>
        <div className="builder-row">
          <label>
            <span>Up to</span>
            <span className="amount-cur">
              <input className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <select
                className="field"
                aria-label="Currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as "ada" | "usd")}
              >
                <option value="ada">ADA</option>
                <option value="usd">tUSD</option>
              </select>
            </span>
          </label>
          <label>
            <span>Every (days)</span>
            <input className="field" inputMode="numeric" value={every} onChange={(e) => setEvery(e.target.value)} />
          </label>
          <label>
            <span>For (months)</span>
            <input className="field" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
          </label>
        </div>
        <label>
          <span>Send customers back to (optional, https)</span>
          <input
            className="field"
            value={returnUrl}
            onChange={(e) => setReturnUrl(e.target.value)}
            placeholder="https://your-site.example/subscribed"
          />
        </label>
      </div>

      {check && "error" in check && to.trim() && <p className="error">{check.error}</p>}

      {ok && (
        <section className="builder-out">
          <h2>Your link</h2>
          <div className="out-row">
            <code className="out-code">{link}</code>
            <button className="btn-line" onClick={() => copy("link", link)}>
              {copied === "link" ? "Copied" : "Copy link"}
            </button>
          </div>
          <h2>A button for your site</h2>
          <div className="out-row">
            <code className="out-code">{button}</code>
            <button className="btn-line" onClick={() => copy("button", button)}>
              {copied === "button" ? "Copied" : "Copy HTML"}
            </button>
          </div>
          <p className="out-preview">
            <a href={link} className="sub-button">
              Subscribe with Writ
            </a>
            <span className="muted small">Preview</span>
          </p>
          <p className="muted small">
            When a customer approves, the checkout sends them back with their account details in <code>writ_account</code>.
            Open that account in the app with this wallet to pull payments.
          </p>
        </section>
      )}

      {ok && (
        <section className="builder-out site-box">
          <h2>For your site</h2>
          <p className="muted small">A plain link to paste anywhere in your HTML:</p>
          <div className="out-row">
            <code className="out-code">{plainLink}</code>
            <button className="btn-line" onClick={() => copy("plain", plainLink)}>
              {copied === "plain" ? "Copied" : "Copy HTML"}
            </button>
          </div>
          <p className="muted small">
            On your server, keep the <code>writ_account</code> a customer comes back with, and check it before serving
            paid content. <code>isSubscribed</code> reads the chain; it needs no wallet and no key.
          </p>
          <div className="out-row">
            <pre className="out-code out-pre">{server}</pre>
            <button className="btn-line" onClick={() => copy("server", server)}>
              {copied === "server" ? "Copied" : "Copy code"}
            </button>
          </div>
        </section>
      )}
    </main>
  );
}
