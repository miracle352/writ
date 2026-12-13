# Writ: scoped permissions for Cardano smart wallets

## Overview

Cardano has no equivalent of an ERC-20 `approve`. If a merchant wants to
charge you every month, you either sign every payment or lock the money in an
escrow up front. If a bot or an AI agent acts for you, it holds a key that can
move everything.

Writ is a **delegated withdraw-0 script** (a "spender") for the
[contracts-library](https://github.com/input-output-hk/contracts-library)
Smart Wallet. Installed on a wallet, it lets the owner hand out extra keys
(**grants**), each with its own limits:

- how much of each asset it may move per period (ADA and any native token)
- which addresses it may pay
- until when it is valid

A grant holder can then spend from the wallet on its own, within those
limits. Money stays in the owner's wallet until it is actually pulled.
The owner can freeze every grant or revoke one in a single transaction.

Typical grants:

| Grant holder        | Example limits                                        |
|---------------------|-------------------------------------------------------|
| Merchant            | 20 USDM per 30 days, only to the merchant's address   |
| AI agent or bot     | 50 ADA per day, only to 3 known service addresses     |
| Payroll operator    | 2,000 USDM per 30 days, only to the team's addresses  |

## How it fits the Smart Wallet

The library's Smart Wallet already provides:

- one NFT-identified wallet UTxO holding the funds
- an **M-of-N signature floor** whose members and threshold live in a
  **Settings** UTxO (contracts-library Settings protocol)
- a `spenders` map: every listed withdraw-0 script must run and approve every
  `Spend`, and each keeps its own mutable `Data` in the wallet datum
- an **admin** credential that alone can `UpdatePermissions` and `Close`

Writ uses all of this unchanged (no fork):

- The Settings member list contains the owner key(s) **and** every grant key,
  with `threshold = 1`. So any single member satisfies the floor.
- Writ is listed in `spenders`, so it runs on every `Spend` and is what
  actually decides whether a member may spend and how much.
- Adding a key to Settings goes through Settings' own propose → delay → apply
  flow. **New keys therefore only take effect after the owner's chosen delay**,
  while **freezing and revoking are instant** (they only touch Writ's state).

> Because `threshold = 1`, Writ must always be installed when the member list
> contains grant keys. Removing Writ is an admin-only `UpdatePermissions`;
> the off-chain SDK never does that while grant keys are still members.

## Actors

| Actor        | Role |
|--------------|------|
| Owner        | Holds an owner key listed in Writ's state. Unrestricted: may spend anything and may change Writ's state (grant, revoke, freeze). |
| Admin        | The Smart Wallet admin credential: the owner key by default, or a separate cold key named at creation (`admin` in the deployment). Can `Close` the wallet and change its scripts. Not part of Writ. |
| Grant holder | Holds a key with a grant (merchant, agent, operator). May spend only within its grant. |
| Fee collector| The Writ operator. Receives a fixed fee on each spend made by a grant holder. |

## Validator: `writ` (withdraw-0 spender)

### Parameters (fixed at compile time)

| Parameter           | Type          | Meaning |
|---------------------|---------------|---------|
| `wallet`            | `Credential`  | The Smart Wallet's payment credential. |
| `wallet_token_name` | `AssetName`   | Asset name of the wallet's NFT. |
| `fee_address`       | `Address`     | Where the per-action fee goes. |
| `action_fee`        | `Lovelace`    | Fee per grant-holder spend (0 disables it). |

### State (`Data` stored under Writ's hash in the wallet datum's `spenders`)

```
WritState {
  owners: List<VerificationKeyHash>,   -- unrestricted keys, at least one
  frozen: Bool,                        -- true blocks every grant
  grants: Pairs<VerificationKeyHash, Grant>,
}

Grant {
  recipients: List<Address>,           -- full addresses it may pay; never empty
  limits: Pairs<Asset, Int>,           -- max outflow per period, per asset
  period: Int,                         -- period length in POSIX ms, > 0
  valid_until: Int,                    -- POSIX ms; the grant is dead after it
  period_end: Int,                     -- end of the charged period, 0 = none yet
  spent: Pairs<Asset, Int>,            -- outflow charged in that period
}

Asset = (PolicyId, AssetName)          -- ("", "") is lovelace
```

Any asset that is not in `limits` has a limit of 0.

### Redeemer

```
WritAction {
  AsOwner                       -- an owner key signed
  AsGrant { key: VerificationKeyHash }
}
```

### Rules

**Publish (register).** The initial state in the wallet output must be well
formed (see *Well-formed state*). Unregistering is accepted only when Writ is
being removed from the wallet in the same transaction (library helper
`own_withdrawal_removed`), so it cannot be unregistered behind the owner's back.

**Withdraw, `AsOwner`.**

1. At least one key in `owners` (from the wallet *input* state) is in
   `extra_signatories`.
2. The output state is well formed.

Nothing else is restricted: the owner may spend freely and rewrite the state
(add, change or revoke grants, freeze or unfreeze).

**Withdraw, `AsGrant { key }`.**

1. `key` is in `extra_signatories`.
2. `key` has a grant in the input state, and `frozen` is false.
3. Both validity bounds are finite; the upper bound is `<= valid_until`.
4. The whole validity range lies in one period: with
   `end = (lower / period + 1) * period`, the upper bound is `< end`
   (`<=` when exclusive).
5. Net outflow of the wallet, for every asset `a`:
   `out(a) = in(a) - out_value(a)` summed over NFT-bearing UTxOs at `wallet`.
   - If `end == period_end` (same period): `spent(a) + out(a) <= limits(a)`.
   - Otherwise (`end > period_end`): `out(a) <= limits(a)`.
   - `end < period_end` is rejected (no going back in time).
6. Every output not at `wallet` goes to an address in `recipients` or to
   `fee_address`. Nothing else. The submitter's own change must therefore go
   to one of the recipients (for a merchant, its own address), or the fees
   can be paid from the wallet itself, within the lovelace limit.

   > Design note: a first version allowed "other" outputs as long as the
   > transaction's non-wallet inputs covered them. My devnet test showed it
   > is unsound: value is fungible, so a submitter can send its own funds to
   > an allowed recipient and the wallet's funds to anyone, and the totals
   > still balance. Only a strict destination list is safe. The test
   > `wallet_funds_cannot_be_swapped_for_submitter_funds` pins it.
7. No hidden outflow: no proposal procedures, no treasury donation, no
   deposit-taking certificate (library `no_hidden_outflows`).
8. If `action_fee > 0`: an output to `fee_address` holds at least
   `action_fee` lovelace. (Whoever builds the transaction pays it. If it is
   paid out of the wallet, it also counts towards the lovelace limit.)
9. State transition: the output state equals the input state except that this
   grant's `period_end` becomes `end` and its `spent` becomes the new totals
   (rule 5). Owners, `frozen` and all other grants are unchanged.

### Well-formed state

- `owners` is not empty and has no duplicates.
- Grant keys are unique and none of them is also an owner.
- Every grant: `recipients` not empty, `period > 0`, all limits `>= 0`,
  `spent` values `>= 0`.
- Size caps keep the datum small and the script cheap: at most 8 grants,
  16 recipients and 8 limited assets per grant.

## Transactions

| Transaction       | Signed by     | What happens |
|-------------------|---------------|--------------|
| Create account    | owner + admin | Launch Settings (members = owner, plus the keys of any starting grants; threshold 1), mint the Smart Wallet NFT, register and install Writ with its initial state. The initial state may already hold grants (e.g. a checkout that creates an account and a subscription together); Writ's registration check applies the well-formed-state rules to it. |
| Propose key       | owner         | Settings `Propose`: members += new key. |
| Activate grant    | owner         | After the Settings delay: Settings `Apply`, then a zero-outflow `Spend` (`AsOwner`) that writes the grant into Writ's state. |
| Pull / pay        | grant holder  | `Spend` (`AsGrant`): pays allowed recipients within the limits, plus the fee output. |
| Revoke            | owner         | Zero-outflow `Spend` (`AsOwner`) removing the grant. Instant. Removing the key from Settings can follow later. |
| Freeze / unfreeze | owner         | Zero-outflow `Spend` (`AsOwner`) setting `frozen`. Instant. |
| Deposit           | anyone        | Smart Wallet `Deposit` (Writ is not involved). |
| Owner spend       | owner         | `Spend` (`AsOwner`). |
| Close             | owner + admin (one key by default) | One transaction: Smart Wallet `Close` (NFT burned; Writ unregisters, which its `publish` handler allows because the wallet input is spent and not continued), Settings `Close`, and the reference-script outputs spent back. Funds and all deposits return to the owner; every grant ends. |
| Admin close       | admin         | Smart Wallet `Close` alone (NFT burned, Writ unregisters), signed by the admin only; the wallet's funds go to the admin. Settings and reference scripts stay with the owner. For a cold admin cutting off a leaked owner key. |
| Publish reference scripts | owner | Off-chain only, no validator involved: the wallet and Writ scripts go into outputs at a native-script address that only the owner key unlocks (`sig(owner)`). Spends then reference them instead of carrying them. Reclaiming spends those outputs back to the owner. Writ's rules don't depend on how a script is provided. |
| Keeper pull       | grant holder  | An ordinary Pull, made by an off-chain keeper once per period: nothing is pulled if the grant was already charged in the current period, or has expired. The chain enforces the same rules as for any pull. |

## Invariants

1. **Budget.** In any period, the total net outflow charged to a grant never
   exceeds its limit, for every asset.
2. **Destination.** Value released under a grant can only reach that grant's
   recipients (or the single fee output).
3. **Expiry.** No grant can be used after `valid_until`.
4. **Isolation.** A grant holder cannot change owners, `frozen`, or any other
   grant, and cannot reset its own counters.
5. **Owner control.** An owner can always revoke or freeze in one transaction,
   without waiting for any delay.
6. **No new trust.** Writ never takes custody: funds stay in the owner's
   Smart Wallet until spent under the rules above.

## Threats considered

| Threat | Defence |
|--------|---------|
| Grant holder drains the wallet | Rules 5–6: per-period, per-asset budget; payees limited. |
| Grant holder resets its counter | Rule 9: only `period_end`/`spent` of its own grant may change, to the computed values. |
| Back-dating into an old period | Rule 4 and `end < period_end` rejected; validity range must fit one period. |
| Sneaking value out without an output (deposits, donations, proposals) | Rule 7. |
| Routing wallet funds out through "change" | Rule 6: every non-wallet output must be a recipient or `fee_address`. |
| Using another grant's limits | The redeemer names the key, the key must sign, and only that grant is charged. |
| Revoked key still listed in Settings | Writ rejects it (no grant); the floor alone does not authorise spending. |
| Leaked grant key | Loss is capped at two periods' budget (one on each side of a period boundary) until the owner revokes or freezes. |
| Leaked owner key | Out of scope for Writ. The Smart Wallet admin can `Close`. With owner = admin (the default) a leaked owner key is a full loss. With a separate cold admin key (supported off-chain; created `13170468…`, closed by the admin alone `2a917e05…` on preprod) the admin can close the wallet and take its funds without the owner. |
| Grant created just before a period boundary | The first period is shorter than `period`, because periods count from the Unix epoch. Fix planned: a per-grant `start` (changes the script hash). |
| Junk tokens deposited into the wallet | Not a theft risk (unlisted assets have limit 0) and pulls keep working; a depositor allow-list from the library can block it. |
| Parking funds at the wallet's script address with the attacker's stake key | Only the NFT-bearing output counts as the wallet, so value moved to any other output at the script address is charged like a payment (and the library's spend check refuses such outputs anyway). |
| One fee output for pulls from two accounts (double satisfaction) | Rule 6: each account accepts only its own wallet, its grant's recipients and `fee_address` as destinations, so another account's continuation can't sit in the same transaction unless the owner listed it. |

## Relation to the library's spenders

The library's withdrawal scripts (`lovelace_spending_period_limit`,
`full_recipient_allow_list`, `asset_allow_list`, …) never read the
transaction's signatories: each one constrains every spend of the wallet,
the owner's included. Writ's rules depend on which key signed (the redeemer
names it, and it must sign), so each grant has its own limits while owners
stay unrestricted. The two compose: a wallet may list a library spender next
to Writ in `spenders` as a wallet-wide cap, since the Smart Wallet runs every
listed spender on every `Spend`.

## Out of scope (for now)

- **Trade grants** (swap up to X of asset A only if at least rate × X of
  asset B reaches the owner in the same transaction). Planned as a second
  grant kind.
- Fees as a percentage of value moved.
- Sharing one Writ deployment between many wallets (needs the Smart Wallet's
  planned shared-script support).
