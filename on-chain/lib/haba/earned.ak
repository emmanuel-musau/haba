use aiken/cbor
use aiken/crypto.{Blake2b_256, Hash, blake2b_256}
use aiken/math
use cardano/transaction.{OutputReference}
use contracts_library/vesting/linear.{bundle_well_formed, vested_quantity}
use haba/constants.{
  agent_fee_lovelace, max_output_lovelace, max_session_ms,
  min_payout_interval_ms, min_reserve,
}
use haba/types.{Clocked, Continuous, PaymentStreamDatum}

/// Milliseconds of accrual that earn `total`: the length, or a clocked payment stream's `work_ms`.
fn budget(datum: PaymentStreamDatum) -> Int {
  when datum.kind is {
    Clocked { work_ms, .. } -> work_ms
    Continuous -> datum.end - datum.start
  }
}

/// When a session clocked in at `clocked_in_at` stops counting, as of `t`.
pub fn session_end(datum: PaymentStreamDatum, clocked_in_at: Int, t: Int) -> Int {
  math.min(t, math.min(clocked_in_at + max_session_ms, datum.end))
}

/// A clocked payment stream whose window has closed by `t`.
pub fn window_closed(datum: PaymentStreamDatum, t: Int) -> Bool {
  when datum.kind is {
    Clocked { .. } -> t >= datum.end
    Continuous -> False
  }
}

/// Milliseconds the payment stream has earned for by `t`, excluding pauses, within `[0, budget]`.
pub fn accrual_time(datum: PaymentStreamDatum, t: Int) -> Int {
  let now = when datum.paused_at is {
    Some(paused_at) -> math.min(t, paused_at)
    None ->
      when datum.kind is {
        Clocked { clocked_in_at: Some(clocked_in_at), .. } ->
          session_end(datum, clocked_in_at, t)
        _ -> t
      }
  }
  math.clamp(now - datum.start - datum.paused_for, 0, budget(datum))
}

/// Pay earned by `t`, rising every millisecond.
pub fn earned(datum: PaymentStreamDatum, t: Int) -> Int {
  vested_quantity(datum.asset.total, 0, budget(datum), accrual_time(datum, t))
}

/// Pay vested by `t`, rising once per `pay_period`; a clocked payment stream vests what it earns.
pub fn vested(datum: PaymentStreamDatum, t: Int) -> Int {
  when datum.kind is {
    Clocked { .. } -> earned(datum, t)
    Continuous -> {
      let length = datum.end - datum.start
      let accrued = accrual_time(datum, t)
      let vested_time = if accrued >= length {
        length
      } else {
        accrued - accrued % datum.pay_period
      }
      vested_quantity(datum.asset.total, 0, length, vested_time)
    }
  }
}

fn payout_interval(datum: PaymentStreamDatum) -> Int {
  math.max(datum.pay_period, min_payout_interval_ms)
}

/// Whole payout intervals by `t`: of accrual time, or of real time within a clocked payment stream's window.
pub fn payout_period(datum: PaymentStreamDatum, t: Int) -> Int {
  let elapsed = when datum.kind is {
    Clocked { .. } -> math.max(0, math.min(t, datum.end) - datum.start)
    Continuous -> accrual_time(datum, t)
  }
  elapsed / payout_interval(datum)
}

/// A payout may run at `t`: a payout interval has passed since the last one with pay vested since,
/// everything has vested, or a clocked payment stream's window has closed.
pub fn payout_due(datum: PaymentStreamDatum, t: Int) -> Bool {
  or {
    accrual_time(datum, t) >= budget(datum),
    window_closed(datum, t),
    and {
      payout_period(datum, t) > datum.paid_periods,
      vested(datum, t) > datum.paid,
    },
  }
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
    when datum.kind is {
      Clocked { work_ms, .. } -> and {
          datum.pay_period == 1000,
          0 < work_ms,
          work_ms <= datum.end - datum.start,
        }
      Continuous -> True
    },
  }
}
