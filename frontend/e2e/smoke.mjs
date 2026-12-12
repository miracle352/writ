// Browser smoke test of the built site against preprod. Read-only: it needs no
// key and spends nothing, so CI runs it on every push.
//
//   just -f frontend/Justfile e2e

import { BASE, connect, injectWallet, newPage, run, testWallet } from "./harness.mjs";

const MERCHANT =
  "addr_test1qzteeet76fjpfzdqa4z7uyqq7xjrm6dxpk6qm00nvnpsltct5h08xjqnry4c770aj0qm40gy5wqkujpeucaguwk3zf7qxyf7hq";

const { browser, page, errors } = await newPage();
const stranger = await testWallet();
await injectWallet(page, stranger);

const expect = (ok, msg) => {
  if (!ok) throw new Error(msg);
};

await run("Writ browser smoke test", [
  [
    "the site shows the live grant from preprod",
    async () => {
      await page.goto(`${BASE}/`);
      await page.locator(".writ.is-filled").waitFor({ timeout: 60_000 });
      const text = await page.locator(".writ-body").innerText();
      expect(/every \d+ days/.test(text), `grant sentence not filled: ${text}`);
    },
  ],
  [
    "the app opens the demo account read-only",
    async () => {
      await page.goto(`${BASE}/app`);
      await page.locator(".summary .status-chip", { hasText: /Open|Frozen/ }).waitFor({ timeout: 60_000 });
      expect((await page.locator(".grant").count()) >= 1, "no grants shown");
      expect((await page.getByRole("heading", { name: "Owner controls" }).count()) === 0, "owner controls shown to a visitor");
    },
  ],
  [
    "a wallet connects and is recognised as a visitor",
    async () => {
      await connect(page);
      await page.getByText("You're viewing this account.").waitFor({ timeout: 30_000 });
    },
  ],
  [
    "a merchant makes a checkout link priced in tUSD",
    async () => {
      await page.goto(`${BASE}/pay`);
      await page.getByPlaceholder("Acme Streaming").fill("Smoke Test Co");
      await page.getByPlaceholder("addr_test1…").fill(MERCHANT);
      await page.getByLabel("Currency").selectOption("usd");
      await page.locator(".amount-cur input").fill("5");
      const link = await page.locator(".out-code").first().innerText();
      expect(link.includes("usd=5"), `link has no usd=5: ${link}`);
      await page.goto(link);
      const writ = await page.locator(".pay-writ").innerText();
      expect(writ.includes("5 tUSD") && writ.includes("Smoke Test Co"), `checkout doesn't show the request: ${writ}`);
      await page.getByRole("button", { name: "Connect wallet" }).click();
      await page.getByRole("button", { name: /Test wallet/ }).click();
      await page.getByRole("button", { name: "Get 100 tUSD" }).waitFor();
      await page.getByRole("button", { name: "Approve and add funds" }).waitFor();
    },
  ],
  [
    "a bad link is refused",
    async () => {
      await page.goto(`${BASE}/pay?to=not-an-address&ada=5`);
      await page.getByText("This subscription link doesn't work.").waitFor();
    },
  ],
  [
    "no page errors",
    async () => {
      await browser.close();
      expect(errors.length === 0, errors.join("; "));
    },
  ],
]);
