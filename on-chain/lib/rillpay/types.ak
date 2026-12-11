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
}

pub type SpendRedeemer {
  Pause
  Resume
  TopUp
  Cancel
  Payout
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
