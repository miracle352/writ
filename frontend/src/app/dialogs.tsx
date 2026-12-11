import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import { describeProvider, hostedChainAvailable, type ProviderSettings } from "./provider";
import { connectWallet, installedWallets, type ConnectedWallet } from "./wallet";
import { deploymentFromJson, type SavedAccount, accountId } from "./accounts";
import { explain } from "./useTx";

/* ---------------------------------------------------------------- Settings */

export function SettingsDialog({
  value,
  onSave,
  onClose,
}: {
  value: ProviderSettings;
  onSave: (s: ProviderSettings) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<ProviderSettings["kind"]>(value.kind);
  const [demeter, setDemeter] = useState(value.kind === "demeter" ? value.apiKey : "");
  const [blockfrost, setBlockfrost] = useState(value.kind === "blockfrost" ? value.projectId : "");
  const [koios, setKoios] = useState(value.kind === "koios" ? value.token ?? "" : "");
  const [error, setError] = useState("");
  const [hosted, setHosted] = useState<boolean | null>(null);
  useEffect(() => {
    hostedChainAvailable().then(setHosted);
  }, []);

  const save = () => {
    if (kind === "demeter" && !demeter.trim()) return setError("Paste your Demeter endpoint URL or key.");
    if (kind === "blockfrost" && !/^preprod[A-Za-z0-9]+$/.test(blockfrost.trim())) {
      return setError("A preprod Blockfrost project ID starts with “preprod”.");
    }
    if (kind === "hosted") return onSave({ kind: "hosted" });
    onSave(
      kind === "demeter"
        ? { kind, apiKey: demeter.trim() }
        : kind === "blockfrost"
          ? { kind, projectId: blockfrost.trim() }
          : { kind: "koios", token: koios.trim() || undefined },
    );
  };

  return (
    <Modal title="Chain provider" onClose={onClose}>
      <p className="muted">
        The app reads preprod and submits transactions through this provider. Keys are saved in this
        browser only and sent to nobody but the provider. Now using: {describeProvider(value)}.
      </p>
      <fieldset className="choices">
        <legend className="sr-only">Provider</legend>
        {hosted !== false && (
          <label className={kind === "hosted" ? "is-on" : ""}>
            <input
              type="radio"
              name="p"
              checked={kind === "hosted"}
              disabled={hosted === null}
              onChange={() => setKind("hosted")}
            />
            <span>
              <strong>Demeter, run by this site</strong>
              <span>{hosted === null ? "Checking…" : "The default here. No key needed."}</span>
            </span>
          </label>
        )}
        <label className={kind === "koios" ? "is-on" : ""}>
          <input type="radio" name="p" checked={kind === "koios"} onChange={() => setKind("koios")} />
          <span>
            <strong>Koios</strong>
            <span>Works with no key. Add a token for higher limits.</span>
          </span>
        </label>
        {kind === "koios" && (
          <input
            className="field"
            placeholder="Koios token (optional)"
            value={koios}
            onChange={(e) => setKoios(e.target.value)}
            autoComplete="off"
          />
        )}
        <label className={kind === "demeter" ? "is-on" : ""}>
          <input type="radio" name="p" checked={kind === "demeter"} onChange={() => setKind("demeter")} />
          <span>
            <strong>Demeter</strong>
            <span>Your own preprod Blockfrost port: its endpoint URL or key from the Demeter Console.</span>
          </span>
        </label>
        {kind === "demeter" && (
          <input
            className="field"
            placeholder="Endpoint URL or API key"
            value={demeter}
            onChange={(e) => setDemeter(e.target.value)}
            autoComplete="off"
          />
        )}
        <label className={kind === "blockfrost" ? "is-on" : ""}>
          <input type="radio" name="p" checked={kind === "blockfrost"} onChange={() => setKind("blockfrost")} />
          <span>
            <strong>Blockfrost</strong>
            <span>A preprod project ID.</span>
          </span>
        </label>
        {kind === "blockfrost" && (
          <input
            className="field"
            placeholder="preprod…"
            value={blockfrost}
            onChange={(e) => setBlockfrost(e.target.value)}
            autoComplete="off"
          />
        )}
      </fieldset>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        <button className="btn-ink" onClick={save}>
          Save provider
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Wallet */

export function WalletDialog({ onConnected, onClose }: { onConnected: (w: ConnectedWallet) => void; onClose: () => void }) {
  const wallets = installedWallets();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  return (
    <Modal title="Connect a wallet" onClose={onClose}>
      <p className="muted">Use a preprod wallet with some test ADA. Writ asks it to sign; your keys stay in it.</p>
      {wallets.length === 0 ? (
        <p>
          No Cardano wallet found in this browser. Install{" "}
          <a href="https://eternl.io" target="_blank" rel="noreferrer">
            Eternl
          </a>{" "}
          or{" "}
          <a href="https://www.lace.io" target="_blank" rel="noreferrer">
            Lace
          </a>
          , switch it to preprod, and reload this page.
        </p>
      ) : (
        <ul className="wallet-list">
          {wallets.map((w) => (
            <li key={w.id}>
              <button
                disabled={Boolean(busy)}
                onClick={async () => {
                  setBusy(w.id);
                  setError("");
                  try {
                    onConnected(await connectWallet(w));
                  } catch (e) {
                    setError(explain(e));
                  } finally {
                    setBusy("");
                  }
                }}
              >
                {w.icon && <img src={w.icon} alt="" width={28} height={28} />}
                <span>{w.name}</span>
                <span className="muted">{busy === w.id ? "Waiting for the wallet…" : "Connect"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error">{error}</p>}
      <p className="muted small">
        Need test ADA? Use the{" "}
        <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
          Cardano faucet
        </a>{" "}
        and pick preprod.
      </p>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Import */

export function ImportDialog({ onImport, onClose }: { onImport: (a: SavedAccount) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <Modal title="Open an account" onClose={onClose}>
      <p className="muted">
        Paste an account's details (the JSON from “Account details”, or <code>off-chain/writ-account.json</code>).
        They're public chain data, so sharing them is safe.
      </p>
      <input className="field" placeholder="Name, e.g. Team budget" value={name} onChange={(e) => setName(e.target.value)} />
      <textarea className="field mono" rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="{ … }" />
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        <button
          className="btn-ink"
          onClick={() => {
            try {
              const deployment = deploymentFromJson(text);
              onImport({ id: accountId(deployment), name: name.trim() || "Imported account", deployment });
            } catch (e) {
              setError(`That doesn't look like account details: ${explain(e)}`);
            }
          }}
        >
          Open account
        </button>
      </div>
    </Modal>
  );
}
