import { useCallback, useEffect, useState } from "react";
import { readAccount, type AccountSnapshot } from "./lib/koios";

export type AccountLoad =
  | { status: "loading"; data?: AccountSnapshot }
  | { status: "ok"; data: AccountSnapshot }
  | { status: "error"; error: string; data?: AccountSnapshot };

export function useAccount() {
  const [load, setLoad] = useState<AccountLoad>({ status: "loading" });

  const refresh = useCallback((signal?: AbortSignal) => {
    setLoad((l) => ({ status: "loading", data: l.data }));
    readAccount(signal)
      .then((data) => setLoad({ status: "ok", data }))
      .catch((e) => {
        if (signal?.aborted) return;
        setLoad((l) => ({ status: "error", error: String(e?.message ?? e), data: l.data }));
      });
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    refresh(ctl.signal);
    return () => ctl.abort();
  }, [refresh]);

  return { load, refresh: () => refresh() };
}
