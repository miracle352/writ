# Findings in the tools we used

Things we ran into while building Writ on cardano-init and contracts-library
v0.2.0 (Aiken package v0.1.0). Each has a reproduction and what we did about it.

## 1. `proposeParts` cannot grow a Settings value past its min-UTxO

- **Where:** `@contracts-library/meshjs` 0.2.0, `settings/settings.js`, `proposeParts`.
- **What:** the continuation output copies the Settings UTxO's value exactly.
  The validator allows adding lovelace (spec §4, invariant I9), but the builder
  never does. Launching with the default `minUtxoLovelace` (1.5 ADA) and then
  proposing any value that makes the datum bigger (here, a Smart Wallet
  `WalletConfig` with two members instead of one) fails to build:
  `output "settings": the output holds 1500000 lovelace, less than the 1611940 it needs`.
- **Impact:** a Smart Wallet whose signer list lives in Settings cannot add a
  signer with the default launch amount, unless the caller patches the parts.
- **Workaround in Writ:** launch Settings with 5 ADA (`SETTINGS_LOVELACE`).
- **Suggested fix:** in `proposeParts` / `applyParts`, set the continuation's
  lovelace to `max(input lovelace, min-UTxO of the new output)`.
- **Fix sent upstream:** [contracts-library#141](https://github.com/input-output-hk/contracts-library/pull/141),
  with tests, tried on preprod.

## 2. MeshJS `KoiosProvider(baseUrl)` breaks keyless Koios silently

- **Where:** `@meshsdk/provider` (via `@meshsdk/core` 2.0.1), `KoiosProvider`.
- **What:** constructed with a base URL and no token, it still sets
  `Authorization: Bearer undefined`. Public Koios answers 403, and
  `fetchAddressUTxOs` catches the error and returns `[]`, so a funded wallet
  looks empty ("No UTxOs in the wallet") instead of reporting an auth error.
- **Workaround in Writ:** `createProvider` in `off-chain/src/node.ts` removes
  the header for `KOIOS_URL`.
- **Suggested fix:** only send `Authorization` when a token is given, and let
  fetch errors surface instead of returning an empty list.
- **Reported upstream:** [MeshJS/mesh#891](https://github.com/MeshJS/mesh/issues/891).

## 3. `walletMintParts` always mints the wallet with 1.5 ADA

- **Where:** `@contracts-library/meshjs` 0.2.0, `smart_wallet/smart_wallet.js`,
  `walletMintParts` (`DEFAULT_MIN_UTXO_LOVELACE`).
- **What:** the wallet output's lovelace is fixed at 1.5 ADA, with no option.
  A wallet whose initial datum holds more than an empty spender state (here,
  Writ state with one grant) needs about 2 ADA, so the mint can't be built:
  `output "wallet": the output holds 1500000 lovelace, less than the 2017080 it needs`.
  Found on preprod while building the checkout page.
- **Impact:** a Smart Wallet can't be created with a non-trivial initial
  spender state, and can't be funded in the same transaction that creates it.
- **Workaround in Writ:** `mintAccount` takes a `lovelace` option and replaces
  the `wallet` output (same label, address, NFT and datum) with one holding
  that much; it defaults to 3 ADA when the account starts with grants. This
  also lets the checkout create and fund an account in one transaction.
- **Suggested fix:** a `lovelace` (or `value`) option on `WalletMintParams`,
  defaulting to `max(1.5 ADA, min-UTxO of the output)`.
- **Fix sent upstream:** same pull request,
  [contracts-library#141](https://github.com/input-output-hk/contracts-library/pull/141).

## 4. Keyless Koios can't be read from a browser (by design)

- **Where:** `*.koios.rest` (preprod, preview and mainnet), December 2026.
- **What:** without an API token, the preflight allows any origin but the real
  responses carry no `Access-Control-Allow-Origin`, so a web page can't read
  them. The same calls work from Node.
- **Not a bug:** Koios does this on purpose. Unauthenticated browser requests
  are blocked for CORS, and requests with a Bearer token get the headers
  ([koios-artifacts#397](https://github.com/cardano-community/koios-artifacts/issues/397)).
  We didn't report it again.
- **What Writ does:** the site calls its own `/koios` path, forwarded by Vite
  locally and by `frontend/vercel.json` when deployed, so visitors need no
  token. The hosted site uses Demeter (via `/chain`) by default anyway.
