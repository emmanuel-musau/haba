use aiken/fuzz.{and_then, constant, int_between}
use aiken/math
use aiken/option
use cardano/address.{VerificationKey, from_verification_key}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use haba/earned.{earned, vested}
use haba/types.{Continuous, PaymentStreamDatum}

const key = #"00000000000000000000000000000000000000000000000000000000"

/// A well-formed payment stream and two times `t1 <= t2`, with every time a multiple of `unit` ms.
fn scenario(
  unit: Int,
  pay_period: Option<Int>,
) -> Fuzzer<(PaymentStreamDatum, Int, Int)> {
  let start <- and_then(int_between(0, 1_000_000_000))
  let length <- and_then(int_between(1, 40_000_000))
  let pay_period <- and_then(
    when pay_period is {
      Some(pay_period) -> constant(pay_period)
      None -> int_between(1, length * unit)
    },
  )
  let total <- and_then(int_between(1, 1_000_000_000_000))
  let paused_for <- and_then(int_between(0, 10_000_000))
  let effective_end = start + length + paused_for
  let paused_at <- and_then(fuzz.option(int_between(start, effective_end)))
  let t1 <- and_then(int_between(start - 1_000, effective_end + 1_000))
  let t2 <- and_then(int_between(t1, effective_end + 1_000))
  constant(
    (
      PaymentStreamDatum {
        payer: VerificationKey(key),
        refund_to: from_verification_key(key),
        payee: from_verification_key(key),
        guardian: None,
        asset: VestedAsset { policy: "", name: "", total },
        start: start * unit,
        end: ( start + length ) * unit,
        pay_period,
        paused_at: option.map(paused_at, fn(p) { p * unit }),
        paused_for: paused_for * unit,
        paid_periods: 0,
        paid: 0,
        kind: Continuous,
      },
      t1 * unit,
      t2 * unit,
    ),
  )
}

test prop_bounded((d, t, _) via scenario(1, None)) {
  let w = vested(d, t)
  let e = earned(d, t)
  0 <= w && w <= e && e <= d.asset.total
}

test prop_non_decreasing((d, t1, t2) via scenario(1, None)) {
  earned(d, t1) <= earned(d, t2) && vested(d, t1) <= vested(d, t2)
}

test prop_constant_while_paused((d, t1, t2) via scenario(1, None)) {
  when d.paused_at is {
    Some(p) -> {
      let a = math.max(t1, p)
      let b = math.max(t2, p)
      earned(d, a) == earned(d, b) && vested(d, a) == vested(d, b)
    }
    None -> True
  }
}

test prop_total_at_effective_end((d, _, _) via scenario(1, None)) {
  let running = PaymentStreamDatum { ..d, paused_at: None }
  let t = d.end + d.paused_for
  earned(running, t) == d.asset.total && vested(running, t) == d.asset.total
}

test prop_per_second_unlocks_all_earned(
  (d, t, _) via scenario(1_000, Some(1_000)),
) {
  vested(d, t) == earned(d, t)
}
