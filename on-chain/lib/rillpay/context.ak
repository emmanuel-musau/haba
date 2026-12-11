use aiken/interval.{Finite, Interval, IntervalBound}
use cardano/address.{Credential}
use cardano/transaction.{Transaction}
use contracts_library/authorization.{is_authorized}
use rillpay/constants.{max_validity_ms}

/// The lower and upper bounds of a finite validity range at most `max_validity_ms` wide.
pub fn bounds(tx: Transaction) -> (Int, Int) {
  expect  
      Interval {
        lower_bound: IntervalBound { bound_type: Finite(lower), .. },
        upper_bound: IntervalBound { bound_type: Finite(upper), .. },
      }
    = tx.validity_range
  expect upper - lower <= max_validity_ms
  (lower, upper)
}

pub fn authorized(tx: Transaction, credential: Credential) -> Bool {
  is_authorized(credential, tx.extra_signatories, tx.withdrawals)
}
