use cardano/address.{Address, Credential}
use cardano/transaction.{OutputReference}
use contracts_library/vesting/types.{VestedAsset}

/// The terms of one stream, held as the inline datum of its box. Times are
/// POSIX milliseconds.
pub type StreamDatum {
  payer: Credential,
  refund_to: Address,
  payee: Address,
  guardian: Option<Credential>,
  asset: VestedAsset,
  start: Int,
  end: Int,
  step: Int,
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

/// The stream inputs a batched payout pays.
pub type PayoutRedeemer {
  streams: List<OutputReference>,
}

/// The `current` value of the ContractsLibrary settings UTxO.
pub type FeeConfig {
  fee_bps: Int,
  treasury: Address,
}
