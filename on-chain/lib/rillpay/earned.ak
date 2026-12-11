use aiken/cbor
use aiken/crypto.{Blake2b_256, Hash, blake2b_256}
use aiken/math
use cardano/transaction.{OutputReference}
use contracts_library/vesting/linear.{bundle_well_formed, vested_quantity}
use rillpay/constants.{
  agent_fee_lovelace, max_output_lovelace, min_payout_interval_ms, min_reserve,
}
use rillpay/types.{PaymentStreamDatum}

/// Milliseconds the payment stream has run by `t`, excluding pauses, within `[0, end - start]`.
pub fn accrual_time(datum: PaymentStreamDatum, t: Int) -> Int {
  let now = when datum.paused_at is {
    Some(paused_at) -> math.min(t, paused_at)
    None -> t
  }
  math.clamp(now - datum.start - datum.paused_for, 0, datum.end - datum.start)
}

/// Pay earned by `t`, rising every millisecond.
pub fn earned(datum: PaymentStreamDatum, t: Int) -> Int {
  vested_quantity(
    datum.asset.total,
    0,
    datum.end - datum.start,
    accrual_time(datum, t),
  )
}

/// Pay vested by `t`, rising once per `pay_period`.
pub fn vested(datum: PaymentStreamDatum, t: Int) -> Int {
  let length = datum.end - datum.start
  let accrued = accrual_time(datum, t)
  let vested_time = if accrued >= length {
    length
  } else {
    accrued - accrued % datum.pay_period
  }
  vested_quantity(datum.asset.total, 0, length, vested_time)
}

fn payout_interval(datum: PaymentStreamDatum) -> Int {
  math.max(datum.pay_period, min_payout_interval_ms)
}

/// Whole payout intervals the payment stream has run by `t`.
pub fn payout_period(datum: PaymentStreamDatum, t: Int) -> Int {
  accrual_time(datum, t) / payout_interval(datum)
}

/// A payout may run at `t`: a payout interval has passed since the last one, or everything has vested.
pub fn payout_due(datum: PaymentStreamDatum, t: Int) -> Bool {
  accrual_time(datum, t) >= datum.end - datum.start || payout_period(datum, t) > datum.paid_periods
}

/// Lovelace the escrow holds beyond any streamed ADA to fund its remaining payouts.
pub fn reserve_required(datum: PaymentStreamDatum) -> Int {
  let payouts = ( datum.end - datum.start ) / payout_interval(datum) + 1 - datum.paid_periods
  min_reserve + payouts * ( max_output_lovelace + agent_fee_lovelace )
}

/// Asset name of the `i`-th payment stream created by the transaction spending `seed`.
pub fn payment_stream_id(
  seed: OutputReference,
  i: Int,
) -> Hash<Blake2b_256, Data> {
  blake2b_256(cbor.serialise((seed, i)))
}

pub fn datum_well_formed(datum: PaymentStreamDatum) -> Bool {
  and {
    datum.start < datum.end,
    0 < datum.pay_period,
    datum.pay_period <= datum.end - datum.start,
    datum.asset.total > 0,
    datum.paused_for >= 0,
    bundle_well_formed([datum.asset]),
  }
}
