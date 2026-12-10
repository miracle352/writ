// Which chain provider the app uses. Chosen by the person in Settings and kept
// in this browser only (localStorage). Never sent anywhere but the provider.

import { BlockfrostProvider, KoiosProvider } from "@meshsdk/core";

export type ProviderSettings =
  | { kind: "koios"; token?: string }
  | { kind: "demeter"; apiKey: string }
  | { kind: "blockfrost"; projectId: string };

const STORE = "writ.provider";

export function loadProviderSettings(): ProviderSettings {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) return JSON.parse(raw) as ProviderSettings;
  } catch {
    // Storage blocked or corrupt: fall back to public Koios.
  }
  return { kind: "koios" };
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
    case "koios":
      return s.token ? "Koios with your token" : "Public Koios";
    case "demeter":
      return "Demeter";
    case "blockfrost":
      return "Blockfrost";
  }
}

export type ChainProvider = BlockfrostProvider | KoiosProvider;

export function createProvider(s: ProviderSettings): ChainProvider {
  switch (s.kind) {
    case "demeter":
      // Demeter's Blockfrost-compatible endpoint, key in the host name.
      return new BlockfrostProvider(`https://${s.apiKey.trim()}.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`);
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
