# Writ

**Spending permissions for Cardano accounts.** Give a merchant, a bot or an AI
agent its own key with a budget: "up to 20 USDM every 30 days, only to this
address, until June". The chain enforces it. The money stays in your account
until it is actually pulled, and you can revoke or freeze any key in one
transaction.

Built for the Cardano DevX Hackathon (Dec 2026) on IOG's
[contracts-library](https://github.com/input-output-hk/contracts-library)
Smart Wallet, scaffolded with
[cardano-init](https://github.com/input-output-hk/cardano-init).

## Team

- Olupitan Iyanuoluwa Oluwatobi (Miracle), [@miracle352](https://github.com/miracle352)

## Why

Cardano has no `approve()`. If a service wants to charge you every month, you
either sign every payment or lock money in an escrow up front. If a bot or an
agent acts for you, it holds a key that can move everything. Ethereum wallets
(MetaMask, Coinbase) and Solana now ship scoped permissions and allowances;
Cardano doesn't have them yet. The AlphaGrowth DeFi audit lists the missing
pieces this fills: a smart account with spending policies that apps can use
as a signer, policy-bounded keys for agents, and recurring business payments.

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
spec/        Protocol specification
docs/        Findings in the tools we used
```

## Build and test

Needs [just](https://just.systems), [Aiken](https://aiken-lang.org) v1.1.24,
Node.js 22+ and, for the end-to-end tests, Yaci DevKit
(`npm install -g @bloxbean/yaci-devkit`, Linux or macOS; on Windows use WSL2).

```bash
just build   # compile the validator and the SDK
just test    # on-chain tests, SDK tests, then the devnet end-to-end tests
```

What `just test` covers:

- **31 on-chain tests** (`on-chain/lib/writ/logic.test.ak`): every rule and
  every threat in the spec, plus property tests on the budget math. Switching
  off any single rule in the validator makes at least one test fail.
- **SDK tests** (`off-chain/src/writ.test.ts`): the off-chain mirror of the
  budget rules.
- **Devnet end-to-end** (`off-chain/src/writ.integration.test.ts`): on a real
  local chain, an owner creates an account, adds a merchant key, grants it 20
  ADA a day; the merchant pulls within budget (accepted, fee paid), over budget
  (refused), to a thief's address (refused), while frozen (refused); the owner
  revokes and pays out freely.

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

## Security notes

- Our devnet test caught a flaw in the first design: allowing "change"
  outputs as long as the submitter's own inputs covered them can be gamed,
  because ADA is fungible. Destinations are now a strict list. The regression
  test is `wallet_funds_cannot_be_swapped_for_submitter_funds`.
- A leaked grant key can lose at most one period's budget before the owner
  revokes or freezes it.
- The admin key (which can close the wallet) should be a different, cold key.
- [`docs/findings.md`](docs/findings.md) lists issues we found in the
  libraries while building.

## Pre-existing and open-source parts

- The project skeleton, Justfiles and devnet scripts come from **cardano-init**
  (first commit).
- The Smart Wallet and Settings validators and their off-chain builders are
  **contracts-library** v0.2.0 (`@contracts-library/meshjs`,
  `contracts-library-aiken`), used unmodified.
- Transactions are built with **MeshJS**.
- Everything under `on-chain/lib/writ`, `on-chain/validators/writ.ak`,
  `off-chain/src/{writ,cli,node,chain,blueprint}.ts`, their tests, `spec/writ.md`
  and `docs/` is new work from this hackathon.
