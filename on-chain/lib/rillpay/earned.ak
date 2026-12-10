use aiken/cbor
use aiken/crypto.{Blake2b_256, Hash, blake2b_256}
use aiken/math
use cardano/transaction.{OutputReference}
use contracts_library/vesting/linear.{bundle_well_formed, vested_quantity}
use rillpay/constants.{
  max_output_lovelace, min_payout_interval_ms, min_reserve, tip_lovelace,
}
use rillpay/types.{StreamDatum}

/// Milliseconds the stream has run by `t`, excluding pauses, within `[0, end - start]`.
pub fn active(datum: StreamDatum, t: Int) -> Int {
  let now = when datum.paused_at is {
    Some(paused_at) -> math.min(t, paused_at)
    None -> t
  }
  math.clamp(now - datum.start - datum.paused_for, 0, datum.end - datum.start)
}

/// Pay earned by `t`, rising every millisecond.
pub fn earned(datum: StreamDatum, t: Int) -> Int {
  vested_quantity(
    datum.asset.total,
    0,
    datum.end - datum.start,
    active(datum, t),
  )
}

/// Pay unlocked by `t`, rising once per `step`.
pub fn withdrawable(datum: StreamDatum, t: Int) -> Int {
  let length = datum.end - datum.start
  let active = active(datum, t)
  let unlocked = if active >= length {
    length
  } else {
    active - active % datum.step
  }
  vested_quantity(datum.asset.total, 0, length, unlocked)
}

fn payout_interval(datum: StreamDatum) -> Int {
  math.max(datum.step, min_payout_interval_ms)
}

/// Whole payout intervals the stream has run by `t`.
pub fn payout_period(datum: StreamDatum, t: Int) -> Int {
  active(datum, t) / payout_interval(datum)
}

/// A payout may run at `t`: a payout interval has passed since the last one, or everything has unlocked.
pub fn payout_due(datum: StreamDatum, t: Int) -> Bool {
  active(datum, t) >= datum.end - datum.start || payout_period(datum, t) > datum.paid_periods
}

/// Lovelace the box holds beyond any streamed ADA to fund its remaining payouts.
pub fn reserve_required(datum: StreamDatum) -> Int {
  let payouts = ( datum.end - datum.start ) / payout_interval(datum) + 1 - datum.paid_periods
  min_reserve + payouts * ( max_output_lovelace + tip_lovelace )
}

/// Asset name of the `i`-th stream created by the transaction spending `seed`.
pub fn stream_id(seed: OutputReference, i: Int) -> Hash<Blake2b_256, Data> {
  blake2b_256(cbor.serialise((seed, i)))
}

pub fn datum_well_formed(datum: StreamDatum) -> Bool {
  and {
    datum.start < datum.end,
    0 < datum.step,
    datum.step <= datum.end - datum.start,
    datum.asset.total > 0,
    datum.paused_for >= 0,
    bundle_well_formed([datum.asset]),
  }
}
