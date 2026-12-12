// Browser test of real transactions on preprod: the demo account's merchant
// key pulls 1 ADA, then 1 tUSD, through the app. It spends test funds, so it
// needs E2E_MNEMONIC (the merchant's test wallet) and never runs in CI.
//
//   E2E_MNEMONIC="word word …" just -f frontend/Justfile e2e-flows

import { BASE, connect, injectWallet, newPage, run, testWallet, waitForTx } from "./harness.mjs";

const words = process.env.E2E_MNEMONIC?.trim().split(/\s+/);
if (!words) {
  console.log("E2E_MNEMONIC isn't set: skipping the transaction flows.");
  process.exit(0);
}

const { browser, page, errors } = await newPage();
await injectWallet(page, await testWallet(words));

async function pull(ticker, amount) {
  const card = page.locator(".grant.is-you");
  const select = card.locator("select.suffix-select");
  if (await select.count()) await select.selectOption({ label: ticker });
  await card.locator("input").first().fill(amount);
  await card.getByRole("button", { name: `Pull ${ticker}` }).click();
  const text = await waitForTx(page);
  if (!text.includes("Confirmed")) throw new Error(text);
  await page.locator(".tx-panel .icon-button").click();
}

await run("Writ browser flows (preprod, spends test funds)", [
  [
    "the merchant key is recognised as a grant holder",
    async () => {
      await page.goto(`${BASE}/app`);
      await page.locator(".summary .status-chip", { hasText: "Open" }).waitFor({ timeout: 60_000 });
      await connect(page);
      await page.getByText("You hold a grant on this account.").waitFor({ timeout: 30_000 });
    },
  ],
  ["pull 1 ADA", () => pull("ADA", "1")],
  ["pull 1 tUSD", () => pull("tUSD", "1")],
  [
    "no page errors",
    async () => {
      await browser.close();
      if (errors.length) throw new Error(errors.join("; "));
    },
  ],
]);
