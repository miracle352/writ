//// Tests for Writ's rules (spec/writ.md). Each test names the rule or the
//// threat it covers.

use aiken/fuzz
use aiken/interval.{Interval}
use cardano/address.{
  Address, Inline, Script, VerificationKey, from_script, from_verification_key,
}
use cardano/assets.{Assets}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/types.{WalletDatum} as wallet_types
use writ/logic.{charge, period_end, state_valid, validate_withdraw}
use writ/types.{
  Allowance, AsGrant, AsOwner, Grant, WritAction, WritState,
}

// ----------------------------------------------------------------------------
// Fixtures
// ----------------------------------------------------------------------------

const own_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const wallet_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const wallet_token = "wallet"

const owner = #"0000000000000000000000000000000000000000000000000000000a"

const merchant = #"0000000000000000000000000000000000000000000000000000000b"

const agent = #"0000000000000000000000000000000000000000000000000000000c"

const thief = #"0000000000000000000000000000000000000000000000000000000d"

const usdm = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const usdm_name = "USDM"

const day = 86_400_000

const fee = 300_000

fn merchant_address() -> Address {
  from_verification_key(#"1111111111111111111111111111111111111111111111111111111b")
}

fn thief_address() -> Address {
  from_verification_key(thief)
}

fn fee_address() -> Address {
  from_verification_key(#"fefefefefefefefefefefefefefefefefefefefefefefefefefefefe")
}

fn wallet_address() -> Address {
  from_script(wallet_hash)
}

fn nft() -> Assets {
  assets.from_asset(wallet_hash, wallet_token, 1)
}

/// Merchant grant: up to 20 ADA and 50 USDM per day, only to the merchant.
fn merchant_grant(period_end: Int, spent: List<Int>) -> Grant {
  Grant {
    recipients: [merchant_address()],
    limits: [
      Allowance { policy: "", name: "", amount: 20_000_000 },
      Allowance { policy: usdm, name: usdm_name, amount: 50 },
    ],
    period: day,
    valid_until: 100 * day,
    period_end,
    spent,
  }
}

fn base_state() -> WritState {
  WritState {
    owners: [owner],
    frozen: False,
    grants: [Pair(merchant, merchant_grant(0, [0, 0]))],
  }
}

fn wallet_output(value: Assets, state: WritState) -> Output {
  let state_data: Data = state
  Output {
    address: wallet_address(),
    value: assets.merge(value, nft()),
    datum: InlineDatum(
      WalletDatum { spenders: [Pair(own_hash, state_data)], depositors: [] },
    ),
    reference_script: None,
  }
}

fn input_of(output: Output, ix: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
      output_index: ix,
    },
    output,
  }
}

fn plain_output(address: Address, value: Assets) -> Output {
  Output { address, value, datum: NoDatum, reference_script: None }
}

fn ada(n: Int) -> Assets {
  assets.from_lovelace(n)
}

fn usdm_of(n: Int) -> Assets {
  assets.from_asset(usdm, usdm_name, n)
}

/// Day 10, a 1-hour validity window.
fn day10() -> Interval {
  interval.between(10 * day + 1_000, 10 * day + 3_600_000)
}

/// A wallet holding 100 ADA + 500 USDM pays `pay` to the merchant, with the
/// fee output funded by the merchant's own input.
fn pull_tx(
  current: WritState,
  next: WritState,
  pay: Assets,
  signer: ByteArray,
  range: Interval,
) -> Transaction {
  let held = assets.merge(ada(100_000_000), usdm_of(500))
  let left = assets.merge(held, assets.negate(pay))
  Transaction {
    ..placeholder,
    inputs: [
      input_of(wallet_output(held, current), 0),
      input_of(plain_output(merchant_address(), ada(5_000_000)), 1),
    ],
    outputs: [
      wallet_output(left, next),
      plain_output(merchant_address(), pay),
      plain_output(fee_address(), ada(fee)),
      plain_output(merchant_address(), ada(5_000_000 - fee)),
    ],
    extra_signatories: [signer],
    validity_range: range,
  }
}

fn run(tx: Transaction, action: WritAction) -> Bool {
  validate_withdraw(
    tx,
    Script(wallet_hash),
    wallet_token,
    own_hash,
    fee_address(),
    fee,
    action,
  )
}

/// The state Writ expects after the merchant is charged `spent` on day 10.
fn charged(spent: List<Int>) -> WritState {
  WritState {
    ..base_state(),
    grants: [Pair(merchant, merchant_grant(11 * day, spent))],
  }
}

// ----------------------------------------------------------------------------
// Grant spending
// ----------------------------------------------------------------------------

test grant_pulls_within_limit() {
  let tx =
    pull_tx(base_state(), charged([10_000_000, 0]), ada(10_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test grant_pulls_stablecoin_within_limit() {
  let tx = pull_tx(base_state(), charged([0, 30]), usdm_of(30), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test grant_cannot_exceed_limit() fail {
  let tx =
    pull_tx(base_state(), charged([25_000_000, 0]), ada(25_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test grant_cannot_exceed_limit_across_pulls_in_same_period() fail {
  let current =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(11 * day, [15_000_000, 0]))],
    }
  let tx =
    pull_tx(current, charged([25_000_000, 0]), ada(10_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test grant_budget_resets_in_new_period() {
  // Fully spent on day 9; day 10 is a new period.
  let current =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(10 * day, [20_000_000, 50]))],
    }
  let tx =
    pull_tx(current, charged([10_000_000, 0]), ada(10_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test grant_cannot_move_unlisted_asset() fail {
  let other = assets.from_asset(#"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd", "X", 1)
  let held = assets.merge(ada(100_000_000), other)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [input_of(wallet_output(held, base_state()), 0)],
      outputs: [
        wallet_output(ada(100_000_000), charged([0, 0])),
        plain_output(merchant_address(), other),
        plain_output(fee_address(), ada(fee)),
      ],
      extra_signatories: [merchant],
      validity_range: day10(),
    }
  run(tx, AsGrant { key: merchant })
}

// ----------------------------------------------------------------------------
// Known attack classes (SECURITY.md)
// ----------------------------------------------------------------------------

/// The wallet's script address, but with the attacker's staking key. Funds
/// parked here aren't the wallet (no NFT) and their stake would earn for the
/// attacker.
fn parked_address() -> Address {
  Address {
    payment_credential: Script(wallet_hash),
    stake_credential: Some(Inline(VerificationKey(thief))),
  }
}

test parking_funds_at_the_wallet_script_counts_as_spending() fail {
  // Moving 90 ADA to a copy of the wallet address is charged like a payment,
  // and 90 ADA is over the 20 ADA limit.
  let held = ada(100_000_000)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [input_of(wallet_output(held, base_state()), 0)],
      outputs: [
        wallet_output(ada(10_000_000), charged([90_000_000, 0])),
        plain_output(parked_address(), ada(90_000_000)),
        plain_output(fee_address(), ada(fee)),
      ],
      extra_signatories: [merchant],
      validity_range: day10(),
    }
  run(tx, AsGrant { key: merchant })
}

test parking_funds_cannot_skip_the_counter() fail {
  // Even within the limit, parking can't be passed off as free: the grant's
  // counter has to go up by what left the wallet.
  let held = ada(100_000_000)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [input_of(wallet_output(held, base_state()), 0)],
      outputs: [
        wallet_output(ada(95_000_000), charged([0, 0])),
        plain_output(parked_address(), ada(5_000_000)),
        plain_output(fee_address(), ada(fee)),
      ],
      extra_signatories: [merchant],
      validity_range: day10(),
    }
  run(tx, AsGrant { key: merchant })
}

/// A second Writ account, to try one fee for two pulls (double satisfaction).
fn other_wallet_output(value: Assets) -> Output {
  let other = #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
  Output {
    ..wallet_output(ada(0), base_state()),
    address: from_script(other),
    value: assets.merge(value, assets.from_asset(other, wallet_token, 1)),
  }
}

test one_fee_cannot_serve_two_accounts() fail {
  // Two accounts pulled in one transaction with a single fee output: this
  // account's rule refuses the other account's output as a destination.
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        input_of(wallet_output(ada(100_000_000), base_state()), 0),
        input_of(other_wallet_output(ada(100_000_000)), 1),
      ],
      outputs: [
        wallet_output(ada(95_000_000), charged([5_000_000, 0])),
        other_wallet_output(ada(95_000_000)),
        plain_output(merchant_address(), ada(10_000_000)),
        plain_output(fee_address(), ada(fee)),
      ],
      extra_signatories: [merchant],
      validity_range: day10(),
    }
  run(tx, AsGrant { key: merchant })
}

test junk_tokens_do_not_block_pulls() {
  // Anyone can deposit tokens into a wallet. They stay put, and pulls of the
  // listed assets keep working.
  let junk = assets.from_asset(#"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd", "JUNK", 1_000)
  let held = assets.merge(ada(100_000_000), junk)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        input_of(wallet_output(held, base_state()), 0),
        input_of(plain_output(merchant_address(), ada(5_000_000)), 1),
      ],
      outputs: [
        wallet_output(assets.merge(ada(90_000_000), junk), charged([10_000_000, 0])),
        plain_output(merchant_address(), ada(10_000_000)),
        plain_output(fee_address(), ada(fee)),
        plain_output(merchant_address(), ada(5_000_000 - fee)),
      ],
      extra_signatories: [merchant],
      validity_range: day10(),
    }
  run(tx, AsGrant { key: merchant })
}

// ----------------------------------------------------------------------------
// Destinations
// ----------------------------------------------------------------------------

test grant_cannot_pay_unlisted_address() fail {
  let held = ada(100_000_000)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [input_of(wallet_output(held, base_state()), 0)],
      outputs: [
        wallet_output(ada(90_000_000), charged([10_000_000, 0])),
        plain_output(thief_address(), ada(9_700_000)),
        plain_output(fee_address(), ada(fee)),
      ],
      extra_signatories: [merchant],
      validity_range: day10(),
    }
  run(tx, AsGrant { key: merchant })
}

test submitter_change_to_its_own_recipient_address_is_allowed() {
  // pull_tx returns the merchant's change to the merchant's address, which is
  // one of the grant's recipients.
  let tx = pull_tx(base_state(), charged([1_000_000, 0]), ada(1_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

/// Regression: found by the devnet end-to-end test. The submitter brings its
/// own ADA and sends it back to itself (an allowed recipient) while the
/// wallet's ADA goes to a thief. Totals balance, so only a strict destination
/// rule stops it.
test wallet_funds_cannot_be_swapped_for_submitter_funds() fail {
  let held = ada(100_000_000)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        input_of(wallet_output(held, base_state()), 0),
        input_of(plain_output(merchant_address(), ada(500_000_000)), 1),
      ],
      outputs: [
        wallet_output(ada(99_000_000), charged([1_000_000, 0])),
        plain_output(thief_address(), ada(1_000_000)),
        plain_output(fee_address(), ada(fee)),
        plain_output(merchant_address(), ada(499_000_000)),
      ],
      extra_signatories: [merchant],
      validity_range: day10(),
    }
  run(tx, AsGrant { key: merchant })
}

test change_to_a_non_recipient_is_rejected() fail {
  let held = ada(100_000_000)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        input_of(wallet_output(held, base_state()), 0),
        input_of(plain_output(thief_address(), ada(10_000_000)), 1),
      ],
      outputs: [
        wallet_output(ada(99_000_000), charged([1_000_000, 0])),
        plain_output(merchant_address(), ada(700_000)),
        plain_output(fee_address(), ada(fee)),
        plain_output(thief_address(), ada(10_000_000)),
      ],
      extra_signatories: [merchant],
      validity_range: day10(),
    }
  run(tx, AsGrant { key: merchant })
}

test hidden_outflow_is_rejected() fail {
  let tx =
    Transaction {
      ..pull_tx(base_state(), charged([1_000_000, 0]), ada(1_000_000), merchant, day10()),
      treasury_donation: Some(1_000_000),
    }
  run(tx, AsGrant { key: merchant })
}

test fee_is_required() fail {
  let tx = pull_tx(base_state(), charged([1_000_000, 0]), ada(1_000_000), merchant, day10())
  let tx =
    Transaction {
      ..tx,
      outputs: [
        wallet_output(ada(99_000_000) |> assets.merge(usdm_of(500)), charged([1_000_000, 0])),
        plain_output(merchant_address(), ada(1_000_000)),
        plain_output(merchant_address(), ada(5_000_000)),
      ],
    }
  run(tx, AsGrant { key: merchant })
}

// ----------------------------------------------------------------------------
// Authorization, freeze, expiry
// ----------------------------------------------------------------------------

test grant_must_be_signed_by_its_key() fail {
  let tx = pull_tx(base_state(), charged([1_000_000, 0]), ada(1_000_000), thief, day10())
  run(tx, AsGrant { key: merchant })
}

test revoked_key_cannot_spend() fail {
  let tx = pull_tx(base_state(), charged([1_000_000, 0]), ada(1_000_000), agent, day10())
  run(tx, AsGrant { key: agent })
}

test frozen_wallet_blocks_grants() fail {
  let current = WritState { ..base_state(), frozen: True }
  let next =
    WritState {
      ..current,
      grants: [Pair(merchant, merchant_grant(11 * day, [1_000_000, 0]))],
    }
  let tx = pull_tx(current, next, ada(1_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test expired_grant_cannot_spend() fail {
  let range = interval.between(200 * day + 1_000, 200 * day + 3_600_000)
  let next =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(201 * day, [1_000_000, 0]))],
    }
  let tx = pull_tx(base_state(), next, ada(1_000_000), merchant, range)
  run(tx, AsGrant { key: merchant })
}

test unbounded_validity_is_rejected() fail {
  let tx =
    pull_tx(base_state(), charged([1_000_000, 0]), ada(1_000_000), merchant, interval.after(10 * day))
  run(tx, AsGrant { key: merchant })
}

// ----------------------------------------------------------------------------
// State integrity
// ----------------------------------------------------------------------------

test grant_cannot_reset_its_counter() fail {
  let current =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(11 * day, [15_000_000, 0]))],
    }
  // Pays 5 ADA but records only 5 ADA spent instead of 20.
  let tx = pull_tx(current, charged([5_000_000, 0]), ada(5_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test grant_cannot_unfreeze_or_add_owner() fail {
  let next =
    WritState { ..charged([1_000_000, 0]), owners: [owner, merchant] }
  let tx = pull_tx(base_state(), next, ada(1_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test grant_cannot_touch_other_grants() fail {
  let agent_grant = merchant_grant(0, [0, 0])
  let current =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(0, [0, 0])), Pair(agent, agent_grant)],
    }
  let next =
    WritState {
      ..current,
      grants: [
        Pair(merchant, merchant_grant(11 * day, [1_000_000, 0])),
        Pair(agent, Grant { ..agent_grant, valid_until: 999 * day }),
      ],
    }
  let tx = pull_tx(current, next, ada(1_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

test validity_spanning_two_periods_is_rejected() fail {
  let range = interval.between(10 * day + 1_000, 11 * day + 1_000)
  let tx = pull_tx(base_state(), charged([1_000_000, 0]), ada(1_000_000), merchant, range)
  run(tx, AsGrant { key: merchant })
}

test backdating_into_an_old_period_is_rejected() fail {
  // Charged up to day 12 already; tries to spend in day 10's period.
  let current =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(12 * day, [20_000_000, 0]))],
    }
  let tx = pull_tx(current, charged([1_000_000, 0]), ada(1_000_000), merchant, day10())
  run(tx, AsGrant { key: merchant })
}

/// Periods are fixed blocks of `period` ms counted from the Unix epoch, so a key
/// can take two full budgets within seconds by pulling on both sides of a
/// boundary, and never more.
test stolen_key_takes_at_most_two_budgets_across_a_boundary() {
  // Just before the day-11 boundary: the full 20 ADA budget of day 10's period.
  let before = interval.between(11 * day - 60_000, 11 * day - 1_000)
  let first =
    pull_tx(base_state(), charged([20_000_000, 0]), ada(20_000_000), merchant, before)
  // Just after it: a new period, the counter starts again, another 20 ADA.
  let after = interval.between(11 * day + 1_000, 11 * day + 60_000)
  let next =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(12 * day, [20_000_000, 0]))],
    }
  let second =
    pull_tx(charged([20_000_000, 0]), next, ada(20_000_000), merchant, after)
  run(first, AsGrant { key: merchant }) && run(second, AsGrant { key: merchant })
}

/// A third pull in the same new period, over the budget by one lovelace.
test stolen_key_cannot_take_more_after_the_boundary() fail {
  let after = interval.between(11 * day + 120_000, 11 * day + 180_000)
  let current =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(12 * day, [20_000_000, 0]))],
    }
  let next =
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(12 * day, [20_000_001, 0]))],
    }
  let tx = pull_tx(current, next, ada(1), merchant, after)
  run(tx, AsGrant { key: merchant })
}

// ----------------------------------------------------------------------------
// Owner
// ----------------------------------------------------------------------------

test owner_can_revoke_and_freeze() {
  let next = WritState { ..base_state(), frozen: True, grants: [] }
  let tx = pull_tx(base_state(), next, ada(0), owner, day10())
  run(tx, AsOwner)
}

test owner_can_spend_freely() {
  let tx = pull_tx(base_state(), base_state(), ada(90_000_000), owner, day10())
  run(tx, AsOwner)
}

test owner_action_needs_owner_signature() fail {
  let next = WritState { ..base_state(), grants: [] }
  let tx = pull_tx(base_state(), next, ada(0), merchant, day10())
  run(tx, AsOwner)
}

test owner_cannot_write_bad_state() fail {
  let next = WritState { ..base_state(), owners: [] }
  let tx = pull_tx(base_state(), next, ada(0), owner, day10())
  run(tx, AsOwner)
}

// ----------------------------------------------------------------------------
// Well-formed state
// ----------------------------------------------------------------------------

test state_rejects_owner_as_grant_key() {
  !state_valid(
    WritState { ..base_state(), grants: [Pair(owner, merchant_grant(0, [0, 0]))] },
  )
}

test state_rejects_grant_without_recipients() {
  !state_valid(
    WritState {
      ..base_state(),
      grants: [Pair(merchant, Grant { ..merchant_grant(0, [0, 0]), recipients: [] })],
    },
  )
}

test state_rejects_misaligned_spent() {
  !state_valid(
    WritState {
      ..base_state(),
      grants: [Pair(merchant, merchant_grant(0, [0]))],
    },
  )
}

// ----------------------------------------------------------------------------
// Properties
// ----------------------------------------------------------------------------

/// Charging never lets the total go over the limit, for any amounts.
test prop_charge_never_exceeds_limit(
  amounts via fuzz.both(fuzz.int_between(0, 1_000), fuzz.int_between(0, 1_000)),
) {
  let (already, out) = amounts
  let limits = [Allowance { policy: "", name: "", amount: 1_000 }]
  when charge(limits, [already], ada(out)) is {
    Some([total]) -> total == already + out && total <= 1_000
    None -> already + out > 1_000
    _ -> False
  }
}

/// The charged period always contains the time it was computed from.
test prop_period_end_contains_time(
  t via fuzz.both(fuzz.int_between(0, 1_000_000_000), fuzz.int_between(1, 100_000)),
) {
  let (time, period) = t
  let end = period_end(time, period)
  end > time && end - period <= time && end % period == 0
}
