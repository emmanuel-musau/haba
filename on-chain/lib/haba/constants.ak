pub const max_validity_ms = 600_000

/// Lovelace each escrow keeps beyond any streamed ADA and its payout budget.
pub const min_reserve = 5_000_000

pub const max_output_lovelace = 2_000_000

pub const max_fee_bps = 100

/// Most lovelace one payment stream adds to the agent fee of a payout.
pub const agent_fee_lovelace = 100_000

/// Shortest time between two payouts of one payment stream: one epoch on preprod and mainnet.
pub const min_payout_interval_ms = 432_000_000

/// Longest an open clocked session counts.
pub const max_session_ms = 86_400_000
