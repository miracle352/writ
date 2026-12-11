import { useEffect, useRef, useState } from "react";
import type { SavedAccount } from "./accounts";

/** The account switcher in the app bar: a styled menu instead of a native select. */
export function AccountMenu({
  accounts,
  current,
  onPick,
  onCreate,
  onOpen,
}: {
  accounts: SavedAccount[];
  current: SavedAccount;
  onPick: (id: string) => void;
  onCreate: () => void;
  onOpen: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    // Focus the current account when the menu opens.
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) root.current?.querySelector<HTMLButtonElement>(".account-trigger")?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role^='menuitem']") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  const pick = (fn: () => void) => {
    fn();
    close(false);
  };

  return (
    <div className="account-menu" ref={root} onKeyDown={onKey}>
      <button
        className="account-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="account-trigger-name">{current.name}</span>
        <svg className="chev" viewBox="0 0 12 8" aria-hidden="true">
          <path d="M1 1.5 6 6.5 11 1.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="account-pop" role="menu" ref={menu} aria-label="Accounts">
          <p className="account-pop-label">Accounts in this browser</p>
          {accounts.map((a) => (
            <button
              key={a.id}
              role="menuitemradio"
              aria-checked={a.id === current.id}
              className="account-item"
              onClick={() => pick(() => onPick(a.id))}
            >
              <span className="account-item-name">{a.name}</span>
              <span className="account-item-note">
                {a.demo ? "Live on preprod" : `${a.deployment.walletSeed.txHash.slice(0, 8)}…`}
              </span>
              {a.id === current.id && (
                <svg className="tick" viewBox="0 0 14 10" aria-hidden="true">
                  <path d="M1 5 5 9 13 1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              )}
            </button>
          ))}
          <div className="account-pop-rule" role="separator" />
          <button role="menuitem" className="account-action" onClick={() => pick(onCreate)}>
            <span className="plus" aria-hidden="true">+</span> Create a new account
          </button>
          <button role="menuitem" className="account-action" onClick={() => pick(onOpen)}>
            <span className="plus" aria-hidden="true">↳</span> Open an account from its details
          </button>
        </div>
      )}
    </div>
  );
}
