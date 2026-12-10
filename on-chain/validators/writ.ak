//// Writ: scoped spending permissions (grants) for the contracts-library Smart
//// Wallet, as a delegated withdraw-0 spender. See spec/writ.md and
//// lib/writ/logic.ak.

use cardano/address.{Address, Credential, Script}
use cardano/assets.{AssetName, Lovelace}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal
use writ/logic.{state_data_valid, validate_withdraw}
use writ/types.{WritAction}

validator writ(
  wallet: Credential,
  wallet_token_name: AssetName,
  fee_address: Address,
  action_fee: Lovelace,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      withdrawal.Spender,
      fn(d) { action_fee >= 0 && state_data_valid(d) },
    )
  }

  withdraw(action: WritAction, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    validate_withdraw(
      self,
      wallet,
      wallet_token_name,
      own_hash,
      fee_address,
      action_fee,
      action,
    )
  }

  else(_) {
    fail
  }
}
