// Shared pieces of the browser tests: a browser, a static server for dist/,
// and a test CIP-30 wallet backed by a MeshWallet, injected into the page.

import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { MeshWallet } from "@meshsdk/core";
import { createProvider } from "writ-off-chain/node";

export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:4173";
const KOIOS = "https://preprod.koios.rest/api/v1";

/** `vite preview` of the built site (it forwards /koios like Vercel does). */
export async function startServer() {
  if (process.env.E2E_BASE_URL) return { stop() {} };
  const proc = spawn("npx", ["vite", "preview", "--port", "4173", "--strictPort"], { stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).ok) return { stop: () => proc.kill() };
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  proc.kill();
  throw new Error("vite preview didn't start");
}

export async function newPage() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { browser, page, errors };
}

/** A preprod MeshWallet from a mnemonic, or a fresh empty one. */
export async function testWallet(words) {
  const provider = createProvider({ kind: "koios-url", url: KOIOS }, "preprod");
  const key = { type: "mnemonic", words: words ?? MeshWallet.brew() };
  const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key });
  await wallet.init();
  return wallet;
}

/** Expose `wallet` to the page as the CIP-30 wallet "Test wallet". */
export async function injectWallet(page, wallet) {
  await page.exposeFunction("__w_networkId", () => wallet.getNetworkId());
  await page.exposeFunction("__w_change", () => wallet.getChangeAddressHex());
  await page.exposeFunction("__w_used", () => wallet.getUsedAddressesHex());
  await page.exposeFunction("__w_utxos", () => wallet.getUtxosHex());
  await page.exposeFunction("__w_collateral", () => wallet.getCollateralHex());
  await page.exposeFunction("__w_sign", (tx, partial) => wallet.signTx(tx, partial, false));
  await page.exposeFunction("__w_submit", (tx) => wallet.submitTx(tx));
  await page.addInitScript(() => {
    const api = {
      getNetworkId: () => window.__w_networkId(),
      getChangeAddress: () => window.__w_change(),
      getUsedAddresses: () => window.__w_used(),
      getUnusedAddresses: async () => [],
      getRewardAddresses: async () => [],
      getUtxos: () => window.__w_utxos(),
      getCollateral: () => window.__w_collateral(),
      getBalance: async () => "00",
      signTx: (tx, partial) => window.__w_sign(tx, partial),
      signData: async () => {
        throw new Error("not supported");
      },
      submitTx: (tx) => window.__w_submit(tx),
      getExtensions: async () => [],
    };
    window.cardano = {
      testwallet: { name: "Test wallet", icon: "", apiVersion: "1.0.0", enable: async () => api, isEnabled: async () => true },
    };
  });
}

export async function connect(page) {
  await page.locator(".app-bar").getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: /Test wallet/ }).click();
}

/** Wait for the transaction panel to finish; returns its text, throws on error. */
export async function waitForTx(page, timeoutMs = 300_000) {
  const panel = page.locator(".tx-panel");
  await panel.waitFor();
  const t0 = Date.now();
  for (;;) {
    const cls = (await panel.getAttribute("class")) ?? "";
    const text = (await panel.innerText()).replace(/\n+/g, " | ");
    if (cls.includes("is-error")) throw new Error(`transaction failed: ${text}`);
    if (cls.includes("is-done")) return text;
    if (Date.now() - t0 > timeoutMs) throw new Error(`transaction timed out: ${text}`);
    await page.waitForTimeout(2500);
  }
}

/** Run named steps, print a line each, exit non-zero on the first failure. */
export async function run(name, steps) {
  const server = await startServer();
  let failed = false;
  console.log(`${name} (${BASE})`);
  for (const [label, fn] of steps) {
    const t0 = Date.now();
    try {
      await fn();
      console.log(`  ✓ ${label} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } catch (e) {
      console.log(`  ✗ ${label}: ${e instanceof Error ? e.message : String(e)}`);
      failed = true;
      break;
    }
  }
  server.stop();
  process.exit(failed ? 1 : 0);
}
