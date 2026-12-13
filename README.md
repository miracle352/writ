# Writ

[![test](https://github.com/miracle352/writ/actions/workflows/test.yml/badge.svg)](https://github.com/miracle352/writ/actions/workflows/test.yml)

**Live on preprod:** [writ-main.vercel.app](https://writ-main.vercel.app)

**Give someone a budget, not your keys.** Writ adds spending permissions to
Cardano smart wallets: give a merchant, a bot or an agent its own key with a
budget like "up to 20 USDM every 30 days, only to this address, until
June". The chain enforces it. The money stays in your account until it is
actually pulled, and you can freeze or revoke any key in one transaction.

**The film (1:53)**: the story, then a real attack the Cardano node refuses.
Every product shot is a real preprod transaction.
([Full quality](pitch/writ-film.mp4) · [launch post on X](https://x.com/ThePythonBoy352/status/2132115091189383174))

https://github.com/user-attachments/assets/6c49573f-7bd7-4e01-bdc1-0a4edb47f123

| The app: a grant in ADA and tUSD, as its holder sees it | The checkout, priced in tUSD |
|---|---|
| [![The Writ app](docs/img/app.jpg)](https://writ-main.vercel.app/app) | [![The Writ checkout](docs/img/checkout.jpg)](https://writ-main.vercel.app/pay) |

Built solo for the Cardano DevX Hackathon (Dec 2026) on IOG's
[contracts-library](https://github.com/input-output-hk/contracts-library)
Smart Wallet, scaffolded with
[cardano-init](https://github.com/input-output-hk/cardano-init).

## For judges: two minutes

| | |
|---|---|
| **What** | A withdraw-0 spender for the library's Smart Wallet: per-key grants with a budget per asset per period, allowed recipients, an expiry, freeze and revoke. Subscriptions first; payroll and agent wallets on the same primitive. |
| **Try it** | [Site](https://writ-main.vercel.app), [app](https://writ-main.vercel.app/app), [checkout](https://writ-main.vercel.app/pay) on preprod. No setup, no API key. Pitch: [deck](pitch/writ-pitch.pdf), [film](https://github.com/user-attachments/assets/6c49573f-7bd7-4e01-bdc1-0a4edb47f123). |
| **It works** | `just build && just test`: 37 Aiken tests, SDK tests and a devnet end-to-end run, plus a browser test, on every push (badge above). Every flow ran on preprod: [transactions](#deployed-on-preprod). A [scheduled keeper](https://github.com/miracle352/writ/actions/workflows/keeper.yml) pulls 1 ADA an hour from a live account with nobody clicking; the site shows the last pull. |
| **Security** | Strict destinations against double satisfaction, attack tests, mutation checks, a cold admin key: [SECURITY.md](SECURITY.md). `just attack` sends a pull that takes 20 tUSD while its datum says 5; the node refuses it. Unaudited, like the library. |
| **Tools** | contracts-library's Smart Wallet and Settings, not forked. SDK on npm: [`writ-off-chain`](https://www.npmjs.com/package/writ-off-chain). Upstream: [contracts-library#141](https://github.com/input-output-hk/contracts-library/pull/141) (two fixes), [#142](https://github.com/input-output-hk/contracts-library/issues/142) (Writ as a candidate), [MeshJS/mesh#891](https://github.com/MeshJS/mesh/issues/891). |
| **Cost and mainnet** | A pull is 1.2 KB and 0.49 ADA ([Costs](#costs)). Same scripts and parameters as mainnet; what's left before real money: [Mainnet readiness](#mainnet-readiness), [Going live](#going-live). |
| **What's new** | Everything written during the hackathon, against what is reused: [Built during the hackathon](#built-during-the-hackathon). |

## Try it in five minutes

1. Install a CIP-30 wallet such as [Lace](https://www.lace.io) or
   [Eternl](https://eternl.io), switch it to **preprod**, and get test ADA from
   the [faucet](https://docs.cardano.org/cardano-testnets/tools/faucet). If the
   faucet won't send any, [open an issue](https://github.com/miracle352/writ/issues/new?title=tADA%20please&body=My%20preprod%20address:%20)
   with your preprod address and I'll send some.
2. Open [the checkout for a sample merchant](https://writ-main.vercel.app/pay?to=addr_test1qzteeet76fjpfzdqa4z7uyqq7xjrm6dxpk6qm00nvnpsltct5h08xjqnry4c770aj0qm40gy5wqkujpeucaguwk3zf7qxyf7hq&ada=6&every=30&months=12&name=Demo%20merchant)
   and approve it: two signatures create an account that holds the
   merchant's grant and your funds.
3. Open [the app](https://writ-main.vercel.app/app): your account is there.
   Freeze it, unfreeze it, write another grant, or revoke one.

To pay in dollars instead, open
[the same checkout priced in tUSD](https://writ-main.vercel.app/pay?to=addr_test1qzteeet76fjpfzdqa4z7uyqq7xjrm6dxpk6qm00nvnpsltct5h08xjqnry4c770aj0qm40gy5wqkujpeucaguwk3zf7qxyf7hq&usd=5&every=30&months=12&name=Demo%20merchant)
and click "Get 100 tUSD" first. tUSD is a preprod test dollar anyone can
mint; it stands in for a stablecoin like USDM.

No wallet? The app also opens the live demo account read-only, and every
step is covered by `just test` on a local devnet.

## Why

Cardano has no `approve()`. If a service wants to charge you every month, you
either sign every payment or lock money in an escrow up front. If a bot or an
agent acts for you, it holds a key that can move everything. Ethereum wallets
(MetaMask, Coinbase) and Solana now ship scoped permissions and allowances;
Cardano doesn't have them yet.

## How it works

Writ is a plug-in ("delegated spender") for the library's Smart Wallet. Nothing
in the library is forked.

- The **Smart Wallet** holds the funds in one NFT-identified UTxO and runs
  every installed plug-in on every spend.
- Its signer list lives in a **Settings** instance (also from the library):
  the owner plus every granted key, threshold 1. Adding a key goes through
  Settings' propose → delay → apply, so **new keys only work after a delay
  you choose**.
- **Writ** decides what each signer may do. Owners can do anything. A grant
  key can only move what its grant allows, per period and per asset, only to
  its listed addresses, and only before it expires. **Revoking and freezing
  are instant.**
- Each spend by a grant key pays a small fee (default 1 ADA) to Writ's fee
  address, enforced by the validator. The user never pays it; the merchant or
  operator does.
- **Subscriptions run by themselves.** `just keeper` runs as the merchant and
  pulls each grant when its period starts, like a card subscription.
- **Budgets in any asset.** A grant can cap ADA and tokens at once, for
  example 20 ADA and 25 tUSD every 30 days.
- **Cheap pulls.** The owner can put the account's scripts on chain once
  (reference scripts). A pull then drops from 12.5 KB to 1.2 KB (see
  [Costs](#costs)).

The full rules, invariants and threat model are in [`spec/writ.md`](spec/writ.md).

### Why not the library's own spenders?

contracts-library already ships Smart Wallet spenders such as
`lovelace_spending_period_limit`, `full_recipient_allow_list` and
`asset_allow_list`. They are wallet-wide: none of them looks at who signed,
so each one caps every spend, the owner's included, with one limit and one
list for the whole wallet.

Writ is the per-key version. Each key gets its own grant: its own budget per
asset, its own recipients, its own expiry, revocable on its own, while the
owner stays unrestricted and can freeze every grant at once. That is what a
merchant, a payroll bot or an agent needs, and it can't be expressed by
stacking the wallet-wide spenders. They still compose: a wallet can install
a library spender next to Writ as an extra wallet-wide cap, because the
Smart Wallet runs every installed spender on every spend.

## Costs

Measured on preprod, December 2026 (fee in tADA; limits per transaction:
16,384 bytes, 17.5M memory units, 10B CPU steps).

| Transaction | Size | Fee | Memory | CPU |
|---|---|---|---|---|
| Pull, scripts attached | 12,497 B (76%) | 0.82 | 1.36M (7.7%) | 0.46B (4.6%) |
| Pull, reference scripts | 1,176 B (7%) | 0.49 | 1.36M (7.7%) | 0.46B (4.6%) |
| Pull in tUSD, reference scripts | 1,305 B | 0.51 | | |
| Owner writes a grant, reference scripts | 1,047 B | 0.47 | | |
| Owner publishes the reference scripts | | 0.4, plus a 50.9 ADA deposit the owner can take back | | |

A grant key also pays Writ's fee (1 ADA) on each pull. The deposit sits at
an address only the owner's key unlocks (`just reclaim-refs` returns it), so
the owner's wallet never spends it by accident. Each account has its own
scripts, so each account publishes its own.

## Repository

```
on-chain/    Aiken: the writ validator (validators/writ.ak, lib/writ/)
off-chain/   TypeScript SDK (src/writ.ts) and CLI (src/cli.ts), built on
             @contracts-library/meshjs and MeshJS
devnet/      Yaci DevKit local chain for the end-to-end tests
frontend/    The website and app (Vite + React), using the SDK in the browser
pitch/       Pitch deck (PDF and its HTML source)
spec/        Protocol specification
docs/        Findings in the tools I used
```

## Mainnet readiness

Writ isn't on mainnet, on purpose: contracts-library is pre-release and
unaudited, and so is Writ. Putting people's money on it before a review
would be the wrong call. What is ready:

- **Same scripts, same costs.** An account's script hashes don't depend on
  the network (unit test in `off-chain/src/writ.test.ts`), and mainnet's fee
  parameters, execution prices, reference-script cost and Plutus cost models
  are identical to preprod's (checked Dec 12, 2026). The one difference:
  mainnet allows 16.5M memory units per transaction against 17.5M, so a pull
  uses 8.2% instead of 7.7%. The cost table holds.
- **The CLI and SDK take `CARDANO_NETWORK=mainnet`.**
- **An account set up the way a mainnet one would be**, on preprod
  (`off-chain/mainnet-shaped.json`): a 24-hour delay on signer changes,
  the grant written when the account is created (no signer change needed),
  reference scripts on, funded in ADA and tUSD.

| Step | Transaction |
|---|---|
| Settings with a 24-hour signer delay | `7be7eea87c282cfa058142b652ae9253004216140aaf582be8f064fc7d8f88af` |
| Wallet created with the grant, 40 ADA and 50 tUSD | `f343b992aab93f90470efefbef1875509c5989cf57212076fbf24719ed34ecaa` |
| Reference scripts published | `90fd6dea68f6e828e7be2df5cbf1f12202e88975d1bf23fe60ce01fc6e626849` |
| Merchant pulls 5 tUSD (1,146 bytes) | `c1562089bff9e09a4d7023ec3d4c2367007ef4a4a7d86a6dfe8f87d2030cfe84` |
| Owner proposes a new signer; applying it is refused until 24 hours later | `54edef29d1e752e9058f4b6c85dcf1cb8485cba5cc87f5f6199d4b4272f94990` |
| 24 hours later, the owner applies it: the account now has three signers | `6e316705e31eee614709b56bf603377894b016325f3f708b88042d27b17f2ffb` |

Left before real money:

- [ ] An independent review of Writ, and contracts-library's stable release.
- [ ] Grants in real stablecoins (USDM, USDA) in place of tUSD. The
  validator already treats every asset the same way.
- [ ] Recovery for a lost owner key. Today: add a second signer you keep
  offline, through the delayed signer change shown above. Still to build: a
  recovery-only key and a screen for it in the app.
- [ ] The keeper as a hosted service with alerts. Today it runs on a
  schedule in GitHub Actions and retries on its next pass.

## Going live

Writ will launch on mainnet after an independent review and contracts-library's
stable release. Two changes ship with that deployment: a per-grant start time in
the validator, so the first period is a full period, and a cold admin key by
default (already supported off-chain: see `off-chain/admin-demo.json`). The
first use case is subscriptions paid in USDM through the `/pay` checkout. I'm
applying for the Cardano Foundation's mainnet award from this hackathon.

## Built during the hackathon

The first commit (`1f3ac93`, Dec 10) is the untouched cardano-init scaffold:
the gift-card example, the devnet component and the Justfiles. Everything
below was written from Dec 10 to Dec 13, in this repo's history.

| What | Where | Lines |
|---|---|---|
| Protocol spec: actors, grants, rules, threat model | `spec/writ.md` | |
| Writ validator (withdraw-0 spender) and its rules | `on-chain/validators/writ.ak`, `on-chain/lib/writ/logic.ak` | 46 + 244 |
| 37 on-chain tests: rules, threats, attacks, property tests | `on-chain/lib/writ/logic.test.ak` | 658 |
| SDK: accounts, grants, pulls, freeze, close, cold admin, `isSubscribed`, reference scripts, tUSD (on npm as `writ-off-chain`) | `off-chain/src/writ.ts` | 1,013 |
| CLI, keeper, `just attack` (a lying pull the node refuses) | `off-chain/src/cli.ts`, `off-chain/src/attack.ts` | 402 |
| SDK tests, a test pinning every deployed account's addresses, devnet end-to-end test | `off-chain/src/*.test.ts` | 558 |
| Website, app (`/app`), checkout and link builder (`/pay`) | `frontend/src/` | ~6,500 |
| Demeter proxy (keeps the key server-side) and its tests | `frontend/api/` | 145 |
| Browser tests (smoke in CI, real pulls locally) | `frontend/e2e/` | 241 |
| CI on every push, and the keeper every 15 minutes | `.github/workflows/` | |
| Pitch deck, film, security notes, tool findings | `pitch/`, `SECURITY.md`, `docs/findings.md` | |
| Two fixes sent upstream to contracts-library, with tests | [contracts-library#141](https://github.com/input-output-hk/contracts-library/pull/141) | |

Reused, not mine: the Smart Wallet and Settings validators and their
off-chain builders ([contracts-library](https://github.com/input-output-hk/contracts-library)
v0.1.0 / `@contracts-library/meshjs` 0.2.0), MeshJS, Aiken's stdlib, Yaci
DevKit, and cardano-init's devnet component and scripts. The website uses
React, Vite, the Archivo, Newsreader and JetBrains Mono fonts (Fontsource)
and a Pexels stock video. The scaffold's
gift-card validator, spec and SDK were deleted; `off-chain/src/node.ts` and
`chain.ts` keep its provider wiring, rewritten for Writ.

## How this uses cardano-init and contracts-library

Back upstream, from building Writ:

- Two builder fixes for contracts-library, with tests:
  [contracts-library#141](https://github.com/input-output-hk/contracts-library/pull/141).
- Writ proposed for IOG's contract catalog, where none of the 32 entries
  covers spending permissions:
  [contracts-library#142](https://github.com/input-output-hk/contracts-library/issues/142).
- A MeshJS provider bug: [MeshJS/mesh#891](https://github.com/MeshJS/mesh/issues/891).
- Every issue I hit, including one that turned out to be by design:
  [`docs/findings.md`](docs/findings.md).

The project keeps cardano-init's contract between components:

- `on-chain/` builds `blueprint/plutus.json`; `off-chain/` reads the Writ
  validator only from there (bundled into its package at build time) and
  degrades with a clear message when it's missing.
- Chain connections come from `.env` (`INDEXER_URL`, …) with a public
  fallback; the devnet's `dev` writes them.
- Every component's `Justfile` has `build`, `test` and `clean`; only those
  are aggregated at the top level.

cardano-init has no frontend role, and the hackathon asks for one, so
`frontend/` is added next to the generated components. It uses the off-chain
component the way any dApp would use a published SDK: as a package
(`writ-off-chain`, built to `off-chain/dist`), never by reaching into its
source. Its `Justfile` builds that package first. The contracts-library
Smart Wallet and Settings validators come precompiled from
`@contracts-library/meshjs`, as the library intends.

## Build and test

Needs [just](https://just.systems), [Aiken](https://aiken-lang.org) v1.1.24,
Node.js 22+ and, for the end-to-end tests, Yaci DevKit
(`npm install -g @bloxbean/yaci-devkit`, Linux or macOS; on Windows use WSL2).

```bash
just build   # compile the validator, the SDK and the website
just test    # on-chain, SDK and website tests, then the devnet end-to-end tests
```

What `just test` covers:

- **37 on-chain tests** (`on-chain/lib/writ/logic.test.ak`): every rule and
  every threat in the spec (see SECURITY.md), plus property tests on the budget math. Switching
  off any single rule in the validator makes at least one test fail.
- **SDK tests** (`off-chain/src/writ.test.ts`): the off-chain mirror of the
  budget rules, and what the keeper pulls when.
- **Devnet end-to-end** (`off-chain/src/writ.integration.test.ts`): on a real
  local chain, an owner creates an account, adds a merchant key, grants it 20
  ADA; the merchant pulls within budget (accepted, fee paid), over budget
  (refused), to a thief's address (refused), while frozen (refused). The owner
  publishes reference scripts and the merchant pulls through them (under
  2 KB, the thief still refused), then the owner takes the deposit back. A
  grant in tUSD: pulled in tUSD, over budget and ADA refused. The owner
  closes the account in one transaction and gets everything back, tUSD and
  deposits included. A checkout account starts with its grant.
- **Browser tests** (`frontend/e2e/`, Playwright): `just -f frontend/Justfile e2e`
  loads the built site, the app and the checkout against preprod with a test
  wallet (read-only, no keys). `e2e-flows` pulls ADA and tUSD through the app
  as the demo merchant (needs `E2E_MNEMONIC`, so it runs locally only).
- **Website tests** (`frontend/src/lib/writState.test.ts` and
  `frontend/api/chain.test.ts`): decoding the real preprod wallet datum, and
  the Demeter proxy's allowed routes.
- **CI** runs all of it on every push, devnet and browser smoke test
  included (the badge above).

## Run the website and app

```bash
just frontend   # http://localhost:5173, against preprod
```

No key or `.env` needed. The site at `/` reads the demo account through
public Koios; the app at `/app` builds real transactions in the browser with
the Writ SDK:

- **Connect** a CIP-30 wallet (Eternl, Lace, …) on preprod. It signs; keys
  never leave it.
- **Create your own account** (two transactions, about 10 tADA). You become
  its owner.
- **Write a grant**: who, how much, how often, to which addresses, until
  when. A key that isn't a signer yet is added first (propose, wait, apply),
  so the app walks you through three signatures.
- **Pull** from a grant your key holds, **freeze** or **unfreeze** the
  account, **revoke** a grant, **pay out**, or **add funds** (ADA or tUSD).
- **Close** the account: one transaction ends every grant and returns the
  funds and every deposit (Settings, Writ's stake deposit, reference scripts).
- **Open** someone else's account from its details (public chain data).

The checkout at `/pay` is "Subscribe with Writ". A merchant fills in their
name, address, amount and period and gets a link (and a button for their
site). The customer opens it, sees the request written out as a writ, and
approves: a new customer signs twice, with no waiting, and the account is
created with the merchant's grant in it and funded in the same transaction.
With a `return` URL the customer is sent back with the account's details in
`writ_account`, which the merchant opens in the app to pull.

Settings (top right) picks the chain provider. The hosted site runs on its
own [Demeter](https://demeter.run) port by default: `frontend/api/chain.ts`
forwards the app's Blockfrost-style requests to it (only the routes the app
uses), with the key kept in Vercel's environment, never in the browser or the
repo. Without a port the app uses public Koios. Anyone can switch to their own
Koios token, Demeter port or Blockfrost project ID; those keys are saved in
their browser only. `frontend/.env.example` lists the settings, including
`DEMETER_API_KEY` (and optionally `DEMETER_BLOCKFROST_URL`) for running locally on your own port.

Keyless Koios doesn't send CORS headers to browsers (by design; a token
would), so the site calls its own
`/koios` path and the server forwards it: Vite does this locally, and
`frontend/vercel.json` does it when deployed.

To host it on Vercel, import the repo and set the Root Directory to
`frontend`; nothing else. `frontend/scripts/vercel-install.sh` installs the
pinned Aiken, compiles the validators (the same bytes as the preprod
deployment), builds the SDK, then the site.

The hero video is "Elegant Fountain Pen Writing Close-Up" by ed br on Pexels,
used under the Pexels license.

## Pitch

[`pitch/writ-pitch.pdf`](pitch/writ-pitch.pdf): the problem, the product, the
business model and the path to profit. Its source is `pitch/deck.html`,
rendered to PDF with Chromium.

## Deployed on preprod

The demo account lives on the **preprod** testnet (saved in
[`off-chain/writ-account.json`](off-chain/writ-account.json); every script is
parameterised per account, so each new account gets its own addresses).

| What | Value |
|------|-------|
| Writ script hash (withdraw-0 spender) | `e23c6716109acf88f190c232dfb11820845a4b2636ed26f018d79548` |
| Writ stake address | `stake_test17r3rceckzzdvlz83jrpr9ha3rqsggkjtycmw6fhsrrte2jq8hzayt` |
| Smart Wallet script hash = wallet NFT policy ID | `5a5b690557e0ffdfa7a6b534cc6d4650df34d6b86793bd1241ce9680` |
| Smart Wallet address | `addr_test1wpd9k6g92ls0lha8566nfnrdgegd7dxkhpne80gjg88fdqqwgl49l` |
| Settings policy ID | `9908dc896980e423e95c9b9fcd4a477907ff86d48e812182facc1372` |
| Settings address | `addr_test1wzvs3hyfdxqwgglftjdeln22gaus0lux6j8gzgvzltxpxus5qgypp` |

Transactions of the demo (open them on
[preprod.cardanoscan.io](https://preprod.cardanoscan.io)):

| Step | Transaction |
|------|-------------|
| Launch the account's Settings | `bd7701667ef19754858afe0220f15de049fa1d7d0b64abf5a9b5bb148c2acef2` |
| Mint the Smart Wallet with Writ installed | `d6ac1346da67f0a2d1b701abc297e86ee12fe6118cec921807d3547cdf64b24b` |
| Deposit 200 ADA | `a1123da6b8f310a8528e267e425c224df545224390fee10619305c4bc65d505d` |
| Propose the merchant key | `d4d7e2da10d97db20fdd3d728c1ae3e8c193525d08d822b9648c4d603b6d9ff6` |
| Apply it | `5978fa7faad2ff8fb74d2cb6fa9a907358145b7be5d4ada11ec0a6e6023cf472` |
| Grant: 20 ADA per 30 days to the merchant | `11bed4067c9e2ea2696068fe1830de63c0433fac938a64d57580d82366fb7908` |
| Merchant pulls 8 ADA with its own key | `d9be2509dd80fa4a0728fe2ca2403fed50c486a932fb2257172d58a95036f49b` |
| Owner publishes the reference scripts | `279f1c1629d1a320edc4b0920c617237d20cb643f76c101eaa2128d59a120845` |
| Merchant pulls 1 ADA through them (1,281 bytes) | `273e7fcc82d008dea5ab273a59de11f8ca244046031481f5de0c63834e5462c6` |
| Deposit 300 tUSD | `3278ea6bd2ba2dbf29e5c1a42401195c0828d78fb32e77ecc7264af646827822` |
| Grant: 20 ADA and 25 tUSD per 30 days | `86eb75bab2fb581a828f89f734faed11a64849ffc9799766b67a9c74534158d1` |
| Merchant pulls 5 tUSD | `8a09b5131b7bf4d6905a54b2db4796ce97bf5eecb8f71391a0733505910c2b54` |

Subscriptions and checkout:

| Step | Transaction |
|------|-------------|
| Keeper pulls 2 ADA at a period start (`keeper-demo.json`) | `1a06d232145e924d083567976e729e5656efd4472e0114fd13d0aa8f5d17b3ad` |
| ...and again at the next one | `b09125fd02748a16150e6763c9790f7a963eb45e38d8bb3c068198f99bc542fd` |
| Checkout in tUSD: account created with the grant and 15 tUSD, one transaction | `0dda9de7c7b222231ad75262cf6a84dea849f03658b60f718014f9fd72b2f083` |
| Keeper collects the first 5 tUSD from it | `ca33d8c53fa60373318504a58ca3a984af78696776107399762411e41de50f96` |
| Owner closes it from the app: 3 ADA, 10 tUSD and every deposit back, one transaction | `dd29e7300f957024d3d4737abc1f18b01e1af34a921dedaee02352d906459a2c` |
| Owner closes the keeper demo account from the CLI (`just close keeper-demo.json`) | `6139dcab02c524c46f6723dce5439c63b3b6bfbb3a33b0184968cc0165723114` |
| Account created with a separate cold admin key, owner and admin both signing (`admin-demo.json`) | `13170468bbfdda9c009c3f530fcca879c702c2133ceab8e73ec23de93bc1a30b` |
| The cold admin closes that wallet alone, with no owner signature (`just admin-close admin-demo.json`) | `2a917e05c0c8a56396b5f35ababff92b10712ef0ecab8552ad48d4d94b662be6` |

## Use it from the command line

Copy `off-chain/.env.example` to `off-chain/.env.local` and set a provider
(Demeter, Blockfrost or Koios) and a test wallet mnemonic. Then, from
`off-chain/`:

```bash
just create-account                 # owner: Settings + Smart Wallet + Writ
just deposit 100                    # fund it
just whoami                         # (merchant) print your key hash
just add-key <merchant key hash>    # owner: add it to the signer list
just grant <key hash> <merchant address> 20 30   # 20 ADA every 30 days (or 1h, 30m)
just pull <merchant address> 8      # merchant: pull within the grant
just status                         # balance, signers, what each grant has left
just freeze | just unfreeze | just revoke <key hash>
just publish-refs | just reclaim-refs  # owner: cheap pulls, deposit back
just close                          # owner: end every grant, get everything back
just mint-tusd 100                  # preprod test dollars, for token grants
just attack 20 5 <account file>     # grant holder: try to cheat; the node refuses
```

**A cold admin key.** `just create-account <fee address> <fee ada> <delay ms>
<admin key hash>` (with `ADMIN_MNEMONIC` set, since the admin co-signs the
creation) makes a separate key the wallet's admin. That key alone can close
the wallet and take its funds with `just admin-close`, which cuts off a
leaked owner key. See `off-chain/admin-demo.json` and SECURITY.md.

**Subscriptions.** As the merchant, run the keeper. It pulls every grant you
hold when its period starts, and does nothing in between:

```bash
just keeper                         # every 60 s, accounts in writ-account.json
just keeper 0 keeper.json           # one pass, for cron
```

`keeper.json` is a list of `{ "account": <file or deployment>, "to"?, "ada"? }`
(see `keeper.example.json`); without `ada` it pulls the grant's full limit.
On preprod, `keeper-demo.json` holds a 2 ADA every 5 minutes grant that the
keeper collected at each period start. `keeper-live.json` is the account the
scheduled workflow (`.github/workflows/keeper.yml`) pulls 1 ADA an hour
from, with `just keeper-once`.

## Add Writ to your shop

Make a link at [writ-main.vercel.app/pay](https://writ-main.vercel.app/pay)
(it also shows these snippets with your own address filled in), then put it
on your site:

```html
<a href="https://writ-main.vercel.app/pay?to=YOUR_ADDRESS&amp;ada=6&amp;every=30&amp;months=12&amp;name=Your%20Shop&amp;return=https://your-site.example/subscribed">Subscribe with Writ</a>
```

When a customer approves, the checkout sends them to your `return` URL with
their account in `writ_account`. Keep it with the customer, and check it on
your server before serving paid content. `isSubscribed` reads the chain and
needs no wallet. The SDK is on npm as
[`writ-off-chain`](https://www.npmjs.com/package/writ-off-chain), with the
validator inside:

```sh
npm install writ-off-chain @meshsdk/core
```

```js
import { KoiosProvider } from "@meshsdk/core";
import { isSubscribed } from "writ-off-chain";

const provider = new KoiosProvider("preprod");
const MERCHANT_KEY = "<your key hash>"; // `just whoami`

export async function canRead(writAccount) {
  const a = JSON.parse(writAccount);
  const account = { ...a, actionFee: BigInt(a.actionFee) };
  const sub = await isSubscribed({ provider, network: "preprod", account, merchantKey: MERCHANT_KEY });
  return sub.active; // also: sub.remaining, sub.periodEndsAt, sub.validUntil
}
```

`active` means the grant exists, the account isn't frozen and the grant
hasn't expired. A customer who has used up this period's budget is still
active; `remaining` shows what is left.

## Security

[`SECURITY.md`](SECURITY.md) lists what a grant key can and can't do, every
attack I checked (including double satisfaction and parking funds at the
wallet's script address), the test that covers each, and the limits I know
about. In short:

- My devnet test caught a flaw in the first design: allowing "change"
  outputs as long as the submitter's own inputs covered them can be gamed,
  because ADA is fungible. Destinations are now a strict list. The regression
  test is `wallet_funds_cannot_be_swapped_for_submitter_funds`.
- Mutation testing: switching off any one of the rules makes a test fail.
- A leaked grant key can lose at most two periods' budget (one on each side
  of a period boundary) before the owner revokes or freezes it.

## Team

- Olupitan Iyanuoluwa Oluwatobi (Miracle), [@miracle352](https://github.com/miracle352)

## License

Apache-2.0, the same as contracts-library. See [LICENSE](LICENSE).
