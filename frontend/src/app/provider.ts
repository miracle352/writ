// Which chain provider the app uses. Chosen by the person in Settings and kept
// in this browser only (localStorage). Never sent anywhere but the provider.

import { BlockfrostProvider, KoiosProvider } from "@meshsdk/core";

export type ProviderSettings =
  | { kind: "hosted" }
  | { kind: "koios"; token?: string }
  | { kind: "demeter"; apiKey: string }
  | { kind: "blockfrost"; projectId: string };

const STORE = "writ.provider";

/** The person's saved choice, or null when they haven't picked one. */
export function savedProviderSettings(): ProviderSettings | null {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) return JSON.parse(raw) as ProviderSettings;
  } catch {
    // Storage blocked or corrupt.
  }
  return null;
}

export function loadProviderSettings(): ProviderSettings {
  return savedProviderSettings() ?? { kind: "koios" };
}

/** Does this site have its own Demeter port behind /chain? */
export async function hostedChainAvailable(): Promise<boolean> {
  try {
    const res = await fetch("/chain/health", { headers: { accept: "application/json" } });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return false;
    // Blockfrost's health route answers {"is_healthy": true}.
    return (await res.json())?.is_healthy === true;
  } catch {
    return false;
  }
}

export function saveProviderSettings(s: ProviderSettings) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    // Storage blocked: the setting lasts until the page reloads.
  }
}

export function describeProvider(s: ProviderSettings): string {
  switch (s.kind) {
    case "hosted":
      return "Demeter";
    case "koios":
      return s.token ? "Koios with your token" : "Public Koios";
    case "demeter":
      return "Your Demeter key";
    case "blockfrost":
      return "Blockfrost";
  }
}

export type ChainProvider = BlockfrostProvider | KoiosProvider;

export function createProvider(s: ProviderSettings): ChainProvider {
  switch (s.kind) {
    case "hosted":
      // This site's own Demeter port, through api/chain.ts (key stays on the server).
      return new BlockfrostProvider(`${window.location.origin}/chain`);
    case "demeter": {
      // Demeter's Blockfrost-compatible port: the endpoint URL from the Console,
      // or just its key (the key goes in the host name).
      const v = s.apiKey.trim().replace(/\/+$/, "");
      return new BlockfrostProvider(/^https?:\/\//.test(v) ? v : `https://${v}.cardano-preprod.blockfrost-m1.dmtr.host`);
    }
    case "blockfrost":
      return new BlockfrostProvider(s.projectId.trim());
    case "koios": {
      // Koios sends no CORS headers, so the browser goes through this site's
      // /koios path (vite.config.ts locally, vercel.json when deployed).
      const koios = new KoiosProvider(`${window.location.origin}/koios`);
      const ax = (koios as unknown as { _axiosInstance?: { defaults: { headers: Record<string, unknown> } } })
        ._axiosInstance;
      if (ax) {
        // MeshJS sends "Bearer undefined" without a token, which Koios rejects.
        if (s.token?.trim()) ax.defaults.headers.Authorization = `Bearer ${s.token.trim()}`;
        else delete ax.defaults.headers.Authorization;
      }
      return koios;
    }
  }
}
