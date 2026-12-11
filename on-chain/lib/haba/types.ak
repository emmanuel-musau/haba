use cardano/address.{Address, Credential}
use cardano/transaction.{OutputReference}
use contracts_library/vesting/types.{VestedAsset}

/// The terms of one payment stream, held as the inline datum of its escrow. Times are
/// POSIX milliseconds.
pub type PaymentStreamDatum {
  payer: Credential,
  refund_to: Address,
  payee: Address,
  guardian: Option<Credential>,
  asset: VestedAsset,
  start: Int,
  end: Int,
  pay_period: Int,
  paused_at: Option<Int>,
  paused_for: Int,
  paid_periods: Int,
  paid: Int,
  kind: Kind,
}

/// A continuous payment stream earns over its whole length; a clocked one earns `work_ms` of pay
/// only while its payee is clocked in.
pub type Kind {
  Continuous
  Clocked { work_ms: Int, clocked_in_at: Option<Int> }
}

pub type SpendRedeemer {
  Pause
  Resume
  TopUp
  Cancel
  Payout
  ClockIn
  ClockOut
}

pub type MintRedeemer {
  Create { seed: OutputReference }
  Close
}

/// The `current` value of the ContractsLibrary settings UTxO.
pub type FeeConfig {
  fee_bps: Int,
  treasury: Address,
}
