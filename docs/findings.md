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
