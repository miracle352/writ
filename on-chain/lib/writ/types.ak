//// Writ: types shared by the validator, its logic and its tests.
//// See spec/writ.md.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}

/// One asset and an amount of it. Lovelace is policy `""`, name `""`.
pub type Allowance {
  policy: PolicyId,
  name: AssetName,
  amount: Int,
}

/// A grant: what one extra key may do with the wallet.
pub type Grant {
  /// Full addresses this key may pay. Never empty.
  recipients: List<Address>,
  /// Max net outflow per period, per asset. Unlisted assets have limit 0.
  limits: List<Allowance>,
  /// Period length in POSIX milliseconds.
  period: Int,
  /// The grant cannot be used after this POSIX time (ms).
  valid_until: Int,
  /// End of the period currently charged; 0 means nothing charged yet.
  period_end: Int,
  /// Outflow charged in that period, one entry per `limits` entry, same order.
  spent: List<Int>,
}

/// Writ's state, stored under its own hash in the wallet datum's `spenders`.
pub type WritState {
  owners: List<VerificationKeyHash>,
  frozen: Bool,
  grants: Pairs<VerificationKeyHash, Grant>,
}

/// Withdraw redeemer.
pub type WritAction {
  AsOwner
  AsGrant { key: VerificationKeyHash }
}

pub const max_grants = 8

pub const max_recipients = 16

pub const max_limits = 8
