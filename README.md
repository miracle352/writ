# Writ

[![test](https://github.com/miracle352/writ/actions/workflows/test.yml/badge.svg)](https://github.com/miracle352/writ/actions/workflows/test.yml)

**Live on preprod:** [writ-main.vercel.app](https://writ-main.vercel.app)

**Give someone a budget, not your keys.** Writ adds spending permissions to
Cardano smart wallets: give a merchant, a bot or an agent its own key with a
budget like "up to 20 USDM every 30 days, only to this address, until
June". The chain enforces it. The money stays in your account until it is
actually pulled, and you can freeze or revoke any key in one transaction.

[![Writ's website, with a live grant from preprod written out as a document](docs/img/site.jpg)](https://writ-main.vercel.app)

| The app: a grant you hold, with its budget | The checkout: a subscription approved in two signatures |
|---|---|
| [![The Writ app](docs/img/app.jpg)](https://writ-main.vercel.app/app) | [![The Writ checkout](docs/img/checkout.jpg)](https://writ-main.vercel.app/pay) |

Built for the Cardano DevX Hackathon (Dec 2026) on IOG's
[contracts-library](https://github.com/input-output-hk/contracts-library)
Smart Wallet, scaffolded with
[cardano-init](https://github.com/input-output-hk/cardano-init).

The app is at [/app](https://writ-main.vercel.app/app) and the subscription
checkout at [/pay](https://writ-main.vercel.app/pay).

## Try it in five minutes

1. Install [Lace](https://www.lace.io) or [Eternl](https://eternl.io), switch it
   to **preprod**, and get test ADA from the
   [faucet](https://docs.cardano.org/cardano-testnets/tools/faucet). If the
   faucet won't send any, [open an issue](https://github.com/miracle352/writ/issues/new?title=tADA%20please&body=My%20preprod%20address:%20)
   with your preprod address and we'll send some.
2. Open [the checkout for a sample merchant](https://writ-main.vercel.app/pay?to=addr_test1qzteeet76fjpfzdqa4z7uyqq7xjrm6dxpk6qm00nvnpsltct5h08xjqnry4c770aj0qm40gy5wqkujpeucaguwk3zf7qxyf7hq&ada=6&every=30&months=12&name=Demo%20merchant)
   and approve it: two signatures create an account that holds the
   merchant's grant and your funds.
3. Open [the app](https://writ-main.vercel.app/app): your account is there.
   Freeze it, unfreeze it, write another grant, or revoke one.

No wallet? The app also opens the live demo account read-only, and every
step is covered by `just test` on a local devnet.

## Team

- Olupitan Iyanuoluwa Oluwatobi (Miracle), [@miracle352](https://github.com/miracle352)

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

The full rules, invariants and threat model are in [`spec/writ.md`](spec/writ.md).

## Repository

```
on-chain/    Aiken: the writ validator (validators/writ.ak, lib/writ/)
off-chain/   TypeScript SDK (src/writ.ts) and CLI (src/cli.ts), built on
             @contracts-library/meshjs and MeshJS
devnet/      Yaci DevKit local chain for the end-to-end tests
frontend/    The website and app (Vite + React), using the SDK in the browser
pitch/       Pitch deck (PDF and its HTML source)
spec/        Protocol specification
docs/        Findings in the tools we used
```

## How this fits cardano-init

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

- **35 on-chain tests** (`on-chain/lib/writ/logic.test.ak`): every rule and
  every threat in the spec (see SECURITY.md), plus property tests on the budget math. Switching
  off any single rule in the validator makes at least one test fail.
- **SDK tests** (`off-chain/src/writ.test.ts`): the off-chain mirror of the
  budget rules.
- **Devnet end-to-end** (`off-chain/src/writ.integration.test.ts`): on a real
  local chain, an owner creates an account, adds a merchant key, grants it 20
  ADA a day; the merchant pulls within budget (accepted, fee paid), over budget
  (refused), to a thief's address (refused), while frozen (refused); the owner
  revokes and pays out freely.
- **Website tests** (`frontend/src/lib/writState.test.ts`): decoding the real
  preprod wallet datum into the grant the site shows.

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
  account, **revoke** a grant, **pay out**, or **add funds**.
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

Koios doesn't send CORS headers to browsers, so the site calls its own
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

## Use it from the command line

Copy `off-chain/.env.example` to `off-chain/.env.local` and set a provider
(Demeter, Blockfrost or Koios) and a test wallet mnemonic. Then, from
`off-chain/`:

```bash
just create-account                 # owner: Settings + Smart Wallet + Writ
just deposit 100                    # fund it
just whoami                         # (merchant) print your key hash
just add-key <merchant key hash>    # owner: add it to the signer list
just grant <key hash> <merchant address> 20 30   # 20 ADA every 30 days
just pull <merchant address> 8      # merchant: pull within the grant
just status                         # balance, signers, what each grant has left
just freeze | just unfreeze | just revoke <key hash>
```

## Security

[`SECURITY.md`](SECURITY.md) lists what a grant key can and can't do, every
attack we checked (including double satisfaction and parking funds at the
wallet's script address), the test that covers each, and the limits we know
about. In short:

- Our devnet test caught a flaw in the first design: allowing "change"
  outputs as long as the submitter's own inputs covered them can be gamed,
  because ADA is fungible. Destinations are now a strict list. The regression
  test is `wallet_funds_cannot_be_swapped_for_submitter_funds`.
- Mutation testing: switching off any one of the rules makes a test fail.
- A leaked grant key can lose at most one period's budget before the owner
  revokes or freezes it.
- [`docs/findings.md`](docs/findings.md) lists issues we found in the
  libraries while building.

## Pre-existing and open-source parts

- The project skeleton, Justfiles and devnet scripts come from **cardano-init**
  (first commit).
- The Smart Wallet and Settings validators and their off-chain builders are
  **contracts-library** v0.2.0 (`@contracts-library/meshjs`,
  `contracts-library-aiken`), used unmodified.
- Transactions are built with **MeshJS**.
- The website uses React, Vite, the Archivo, Newsreader and JetBrains Mono
  fonts (via Fontsource) and a Pexels stock video; the page, its datum decoder
  and the wax seal are new work.
- Everything under `on-chain/lib/writ`, `on-chain/validators/writ.ak`,
  `off-chain/src/{writ,cli,node,chain,blueprint}.ts`, `frontend/src`, their
  tests, `spec/writ.md` and `docs/` is new work from this hackathon.
