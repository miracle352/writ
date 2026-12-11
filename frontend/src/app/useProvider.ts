import { useEffect, useState } from "react";
import { hostedChainAvailable, saveProviderSettings, savedProviderSettings, type ProviderSettings } from "./provider";

/**
 * The provider to use: the person's saved choice if they made one; otherwise
 * this site's Demeter port when it has one, else public Koios.
 */
export function useProviderSettings() {
  const [settings, setSettings] = useState<ProviderSettings>(() => savedProviderSettings() ?? { kind: "koios" });
  useEffect(() => {
    if (savedProviderSettings()) return;
    let live = true;
    hostedChainAvailable().then((ok) => {
      if (live && ok) setSettings({ kind: "hosted" });
    });
    return () => {
      live = false;
    };
  }, []);
  const save = (s: ProviderSettings) => {
    saveProviderSettings(s);
    setSettings(s);
  };
  return [settings, save] as const;
}
