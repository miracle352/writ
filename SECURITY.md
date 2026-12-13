# Security

Writ runs on Cardano **preprod**. It has **not been audited**, and neither
has the contracts-library it builds on (pre-release, pinned at Aiken
v0.1.0 and `@contracts-library/meshjs` 0.2.0). Use test ADA only.

This page says what a grant key can and can't do, which attacks I checked,
and where each defence is tested. The rules themselves are in
[`spec/writ.md`](spec/writ.md); the tests are in
[`on-chain/lib/writ/logic.test.ak`](on-chain/lib/writ/logic.test.ak).

## What a grant key can do

It can move, within one period, at most its limit of each listed asset, to
its listed recipients, until its end date, while the account isn't frozen,
and only if the transaction pays the Writ fee. Everything else it tries is
rejected by the chain.

It can't: pay anyone else, move an asset that isn't listed, reset or move its
counter, touch other grants, unfreeze the account, add owners, change the
signer list, or close the wallet.

## Attacks I checked

| Attack | Why it fails | Test |
|---|---|---|
| Spend more than the limit, in one pull or across several in a period | The grant's counter is stored on-chain and checked on every pull | `grant_cannot_exceed_limit`, `..._across_pulls_in_same_period`, `prop_charge_never_exceeds_limit` |
| Pay an address that isn't a recipient | Every output must be the wallet, a recipient or the fee address | `grant_cannot_pay_unlisted_address` |
| Swap wallet funds for the submitter's own funds | Same strict destination rule. **My own devnet test found this one** in an earlier, looser rule ("outflow covered by recipients"); the rule was replaced before deployment | `wallet_funds_cannot_be_swapped_for_submitter_funds` |
| Send "change" to a non-recipient | Same rule, no exceptions for change | `change_to_a_non_recipient_is_rejected` |
| Move value out without an output (donation, deposits, proposals) | Rejected outright for grant spends | `hidden_outflow_is_rejected` |
| Park funds at the wallet's script address with the attacker's stake key | Only the NFT-bearing output counts as the wallet, so anything else at that address is charged like a payment; the library's spend check also refuses such outputs | `parking_funds_cannot_skip_the_counter`, `parking_funds_at_the_wallet_script_counts_as_spending` |
| One fee output for pulls from two accounts (double satisfaction) | Each account accepts only its own wallet, recipients and fee address as destinations, so a second account's output is refused | `one_fee_cannot_serve_two_accounts` |
| Move junk tokens someone deposited, or use them to block pulls | Unlisted assets have limit 0; pulls of listed assets keep working | `grant_cannot_move_unlisted_asset`, `junk_tokens_do_not_block_pulls` |
| Reset the counter, or back-date into an old period | The next state must equal exactly what Writ computes; the validity range must fit one period | `grant_cannot_reset_its_counter`, `backdating_into_an_old_period_is_rejected`, `validity_spanning_two_periods_is_rejected` |
| Touch other grants, unfreeze, add an owner | Only this grant's `period_end` and `spent` may change | `grant_cannot_touch_other_grants`, `grant_cannot_unfreeze_or_add_owner` |
| Use a revoked, expired or frozen grant | Checked on every pull | `revoked_key_cannot_spend`, `expired_grant_cannot_spend`, `frozen_wallet_blocks_grants` |
| Skip the fee | A fee output is required | `fee_is_required` |
| Make an owner key also a grantee | Refused when the state is written, including at account creation | `state_rejects_owner_as_grant_key`, devnet step 9 |

**The tests check the right thing.** For each rule I switched the check off
and confirmed a test fails (mutation testing): every one of the 13 rules is
caught. The same was done for the parking and double-satisfaction defences.
The devnet end-to-end run (`just test`) repeats the main attacks against a
real ledger: over-budget, a thief's address, a frozen account, a revoked key.

**Try it on preprod yourself.** `just attack` (in `off-chain/`, with a grant
key as `MNEMONIC`) builds a pull that takes 20 tUSD while the new datum says
5, skips every check in the SDK and skips local script evaluation, so the
transaction reaches the node. The node runs the Writ validator and refuses
it (`PlutusFailure: The PlutusV3 script failed`); nothing lands and the
grant's spent amount is unchanged. Run on Dec 13, 2026 against the
mainnet-shaped account: tx `6982d6cc…` was refused and never appeared on
chain. The code is in `off-chain/src/attack.ts`.

## Limits I know about

- **Signer changes take effect immediately on the demo and app-made
  accounts.** Settings supports a delay between proposing and applying a
  signer change; these accounts use 0 so testers don't wait. Only the owner
  can propose, so this matters only if the owner key is stolen, and then the
  owner key already controls everything. Mainnet accounts should use a delay.
- **The owner is one key, and by default it is also the Smart Wallet's admin.** A stolen owner key can then pay out everything, change Settings and close the wallet. **A separate cold admin key is supported**: `just create-account <fee address> <fee ada> <delay> <admin key hash>` (the admin co-signs the creation, as `ADMIN_MNEMONIC`), saved as `admin` in the account file. The admin alone can then close the wallet and take its funds (`just admin-close`), which cuts off a leaked owner key; the owner can no longer close the wallet without the admin. Shown on preprod: account created with owner and admin both signing (`13170468…`), then closed by the admin alone (`2a917e05…`, `off-chain/admin-demo.json`). This is off-chain only; the Writ validator did not change, and accounts without `admin` keep exactly the same addresses (`off-chain/src/hashes.test.ts`). Owner = admin remains the default. A recovery setup (a second signer behind the Settings delay) is planned.
- **Periods are counted from the Unix epoch, not from the grant.** A 30-day grant's first period ends at the next 30-day boundary since 1970, so it can be shorter than 30 days, and a merchant can pull a full budget twice within days of a subscription starting. The fix is a `start` field in `Grant`, with `period_end = start + ((t - start) / period + 1) * period`. It changes the script hash, so it ships with the next deployment, not in this hackathon build.
- **A stolen grant key** can take at most two periods' budget before the owner freezes or revokes it: one just before a period boundary and one just after (test: `stolen_key_takes_at_most_two_budgets_across_a_boundary`).
- **Bounded state:** at most 8 grants, 16 recipients and 8 limits per grant,
  to keep transactions within size and execution limits.
- **The fee is a flat amount per pull**, set when the account is created.
- **Reference scripts are only a size and fee saving.** The validator checks
  the same rules however the scripts are supplied. The scripts sit at
  `sig(owner)`, so only the owner can move them; if they are spent, the SDK
  attaches the scripts again and spends keep working, only bigger.
- **The keeper holds the merchant's key.** It can only do what that grant
  allows, so a compromised keeper machine is the same as a stolen grant key:
  at most two periods' budget, as above.
- **tUSD is not money.** Anyone can mint it; it only stands in for a
  stablecoin on preprod. On mainnet a grant would name a real stablecoin's
  policy, and the validator treats every asset the same way.
- **Tool issues I found** (and worked around) are in
  [`docs/findings.md`](docs/findings.md).

## The website and app

- Wallet keys never leave the wallet: the app builds transactions and the
  wallet signs them (CIP-30).
- Provider keys someone enters in Settings are kept in that browser only.
- The hosted site's own Demeter key stays on the server; `frontend/api/chain.ts`
  forwards only the routes the app uses (tested in `api/chain.test.ts`).
- On the checkout page the merchant's name comes from the link, so the page
  says it isn't verified and shows the only address payments can go to.

## Reporting

Please open an issue on this repository, or contact
[@miracle352](https://github.com/miracle352) on GitHub.
