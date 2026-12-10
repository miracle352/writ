//// Writ: the rules of the `writ` withdraw-0 spender. See spec/writ.md.

use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use aiken/interval.{Finite}
use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, Assets, Lovelace}
use cardano/transaction.{Output, Transaction}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/withdrawal
use contracts_library/smart_wallet/withdrawal_scripts/hidden_outflow_logic.{
  no_hidden_outflows,
}
use writ/types.{
  Allowance, AsGrant, AsOwner, Grant, WritAction, WritState, max_grants,
  max_limits, max_recipients,
}

// ----------------------------------------------------------------------------
// Well-formed state
// ----------------------------------------------------------------------------

/// Decode `data` as a `WritState` and check that it is well formed.
pub fn state_data_valid(data: Data) -> Bool {
  expect state: WritState = data
  state_valid(state)
}

pub fn state_valid(state: WritState) -> Bool {
  let keys = pairs.keys(state.grants)
  and {
    state.owners != [],
    list.unique(state.owners) == state.owners,
    list.length(keys) <= max_grants,
    list.unique(keys) == keys,
    !list.any(keys, fn(k) { list.has(state.owners, k) }),
    list.all(pairs.values(state.grants), grant_valid),
  }
}

pub fn grant_valid(grant: Grant) -> Bool {
  let assets_listed =
    list.map(grant.limits, fn(a) { Pair(a.policy, a.name) })
  and {
    grant.recipients != [],
    list.length(grant.recipients) <= max_recipients,
    list.length(grant.limits) <= max_limits,
    list.unique(assets_listed) == assets_listed,
    grant.period > 0,
    list.all(grant.limits, fn(a) { a.amount >= 0 }),
    list.length(grant.spent) == list.length(grant.limits),
    list.all(grant.spent, fn(s) { s >= 0 }),
  }
}

// ----------------------------------------------------------------------------
// Withdraw
// ----------------------------------------------------------------------------

/// Validate one `Spend` of the wallet, from Writ's point of view.
pub fn validate_withdraw(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  own_hash: ScriptHash,
  fee_address: Address,
  action_fee: Lovelace,
  action: WritAction,
) -> Bool {
  expect current: WritState =
    withdrawal.own_withdrawal_data_in(self, wallet, wallet_token_name, own_hash)
  expect next: WritState =
    withdrawal.own_withdrawal_data(self, wallet, wallet_token_name, own_hash)
  when action is {
    AsOwner -> and {
        list.any(current.owners, fn(k) { list.has(self.extra_signatories, k) }),
        state_valid(next),
      }
    AsGrant { key } -> {
      expect Some(grant) = pairs.get_first(current.grants, key)
      expect Finite(lower) = self.validity_range.lower_bound.bound_type
      expect Finite(upper) = self.validity_range.upper_bound.bound_type
      let end = period_end(lower, grant.period)
      let in_one_period =
        if self.validity_range.upper_bound.is_inclusive {
          upper < end
        } else {
          upper <= end
        }
      let same_period = end == grant.period_end
      let base =
        if same_period {
          grant.spent
        } else {
          list.map(grant.spent, fn(_) { 0 })
        }
      let outflow = net_outflow(self, wallet, wallet_token_name)
      expect Some(new_spent) = charge(grant.limits, base, outflow)
      let expected =
        WritState {
          ..current,
          grants: pairs.map(
            current.grants,
            fn(k, g) {
              if k == key {
                Grant { ..g, period_end: end, spent: new_spent }
              } else {
                g
              }
            },
          ),
        }
      and {
        list.has(self.extra_signatories, key),
        !current.frozen,
        upper <= grant.valid_until,
        in_one_period,
        end >= grant.period_end,
        destinations_allowed(self, wallet, grant.recipients, fee_address),
        no_hidden_outflows(self),
        fee_paid(self.outputs, fee_address, action_fee),
        next == expected,
      }
    }
  }
}

/// End of the `[start, end)` period containing `time`.
pub fn period_end(time: Int, period: Int) -> Int {
  ( time / period + 1 ) * period
}

/// The wallet's net outflow: NFT-bearing wallet value in minus value out.
pub fn net_outflow(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
) -> Assets {
  let value_in =
    sum_at_credential(
      list.map(self.inputs, fn(i) { i.output }),
      wallet,
      wallet_token_name,
    )
  let value_out = sum_at_credential(self.outputs, wallet, wallet_token_name)
  assets.merge(value_in, assets.negate(value_out))
}

/// Charge `outflow` against `limits`, starting from `base`. Returns the new
/// totals, or `None` if any asset goes over its limit or an unlisted asset
/// leaves the wallet.
pub fn charge(
  limits: List<Allowance>,
  base: List<Int>,
  outflow: Assets,
) -> Option<List<Int>> {
  let unlisted_ok =
    assets.flatten(outflow)
      |> list.all(
          fn(entry) {
            let (policy, name, qty) = entry
            qty <= 0 || list.any(
              limits,
              fn(a) { a.policy == policy && a.name == name },
            )
          },
        )
  if unlisted_ok {
    charge_listed(limits, base, outflow)
  } else {
    None
  }
}

fn charge_listed(
  limits: List<Allowance>,
  base: List<Int>,
  outflow: Assets,
) -> Option<List<Int>> {
  when (limits, base) is {
    ([], []) -> Some([])
    ([a, ..rest_limits], [b, ..rest_base]) -> {
      let out = assets.quantity_of(outflow, a.policy, a.name)
      let total =
        if out > 0 {
          b + out
        } else {
          b
        }
      if total <= a.amount {
        when charge_listed(rest_limits, rest_base, outflow) is {
          Some(rest) -> Some([total, ..rest])
          None -> None
        }
      } else {
        None
      }
    }
    _ -> None
  }
}

/// Value may only leave the wallet towards `recipients` or `fee_address`.
/// Any other output (e.g. the submitter's change) must be covered, asset by
/// asset, by inputs that are not the wallet.
pub fn destinations_allowed(
  self: Transaction,
  wallet: Credential,
  recipients: List<Address>,
  fee_address: Address,
) -> Bool {
  let other_outputs =
    list.filter(
      self.outputs,
      fn(o) {
        o.address.payment_credential != wallet && !list.has(
          recipients,
          o.address,
        ) && o.address != fee_address
      },
    )
  let other_out = sum_values(other_outputs)
  let external_in =
    list.filter(
      self.inputs,
      fn(i) { i.output.address.payment_credential != wallet },
    )
      |> list.map(fn(i) { i.output })
      |> sum_values
  assets.flatten(assets.merge(other_out, assets.negate(external_in)))
    |> list.all(fn(entry) { entry.3rd <= 0 })
}

fn sum_values(outputs: List<Output>) -> Assets {
  list.foldl(outputs, assets.zero, fn(o, acc) { assets.merge(acc, o.value) })
}

/// When `action_fee > 0`, some output to `fee_address` carries at least it.
pub fn fee_paid(
  outputs: List<Output>,
  fee_address: Address,
  action_fee: Lovelace,
) -> Bool {
  action_fee <= 0 || list.any(
    outputs,
    fn(o) {
      o.address == fee_address && assets.lovelace_of(o.value) >= action_fee
    },
  )
}

/// Keys that may use this wallet: owners and grant holders. Used off-chain to
/// build the Settings member list.
pub fn member_keys(state: WritState) -> List<VerificationKeyHash> {
  list.concat(state.owners, pairs.keys(state.grants))
}
