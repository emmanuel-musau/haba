use aiken/interval
use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Spend, Transaction, placeholder,
}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use haba/earned.{earned, payout_due, reserve_required, session_end}
use haba/fixtures.{
  clocked_payment_stream, escrow, hour, own, payee_key, payer_key,
  payment_stream, payment_stream_address, tusd,
}
use haba/payout
use haba/spend
use haba/types.{
  ClockIn, ClockOut, Clocked, Pause, PaymentStreamDatum, Payout, Resume,
  SpendRedeemer, TopUp,
}

const id = #"abcd"

const escrow_ref = OutputReference { transaction_id: #"99", output_index: 0 }

const day = 86_400_000

const width = 600_000

const t1 = 2 * day

/// 400 tUSD for 40 hours: 10 tUSD an hour.
fn fresh() -> PaymentStreamDatum {
  clocked_payment_stream(400_000_000)
}

fn clocked_in(d: PaymentStreamDatum, at: Int) -> PaymentStreamDatum {
  expect Clocked { work_ms, .. } = d.kind
  expect Some(stopped) = d.paused_at
  PaymentStreamDatum {
    ..d,
    paused_at: None,
    paused_for: d.paused_for + at - stopped,
    kind: Clocked { work_ms, clocked_in_at: Some(at) },
  }
}

fn clocked_out(d: PaymentStreamDatum, at: Int) -> PaymentStreamDatum {
  expect Clocked { work_ms, clocked_in_at: Some(clocked_in_at) } = d.kind
  PaymentStreamDatum {
    ..d,
    paused_at: Some(session_end(d, clocked_in_at, at)),
    kind: Clocked { work_ms, clocked_in_at: None },
  }
}

/// Clocked in at `t1` for three hours: 30 tUSD earned.
fn worked() -> PaymentStreamDatum {
  clocked_out(clocked_in(fresh(), t1), t1 + 3 * hour)
}

fn spend_tx(
  d: PaymentStreamDatum,
  new: PaymentStreamDatum,
  lower: Int,
  signers: List<ByteArray>,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [Input { output_reference: escrow_ref, output: escrow(id, d) }],
    outputs: [Output { ..escrow(id, d), datum: InlineDatum(new) }],
    validity_range: interval.between(lower, lower + width),
    extra_signatories: signers,
  }
}

fn run(tx: Transaction, d: PaymentStreamDatum, redeemer: SpendRedeemer) -> Bool {
  spend.validate(tx, escrow_ref, d, redeemer)
}

test clock_in_by_payee() {
  let d = fresh()
  run(spend_tx(d, clocked_in(d, t1 + width), t1, [payee_key]), d, ClockIn)
}

test reject_clock_in_reading_the_lower_bound() fail {
  let d = fresh()
  run(spend_tx(d, clocked_in(d, t1), t1, [payee_key]), d, ClockIn)
}

test reject_clock_in_by_payer() fail {
  let d = fresh()
  run(spend_tx(d, clocked_in(d, t1 + width), t1, [payer_key]), d, ClockIn)
}

test reject_clock_in_twice() fail {
  let d = clocked_in(fresh(), t1)
  let at = t1 + hour
  run(
    spend_tx(
      d,
      PaymentStreamDatum {
        ..d,
        paused_for: d.paused_for + width,
        kind: Clocked { work_ms: 40 * hour, clocked_in_at: Some(at + width) },
      },
      at,
      [payee_key],
    ),
    d,
    ClockIn,
  )
}

test reject_clock_in_after_end() fail {
  let d = fresh()
  run(spend_tx(d, clocked_in(d, d.end + width), d.end, [payee_key]), d, ClockIn)
}

test clock_out_by_payee() {
  let d = clocked_in(fresh(), t1)
  let at = t1 + 3 * hour
  run(spend_tx(d, clocked_out(d, at), at, [payee_key]), d, ClockOut)
}

test reject_clock_out_while_clocked_out() fail {
  let d = fresh()
  run(spend_tx(d, d, t1, [payee_key]), d, ClockOut)
}

test payer_pause_clocks_out() {
  let d = clocked_in(fresh(), t1)
  let at = t1 + hour
  run(spend_tx(d, clocked_out(d, at + width), at, [payer_key]), d, Pause)
}

test reject_payer_resume_of_clocked() fail {
  let d = fresh()
  run(
    spend_tx(
      d,
      PaymentStreamDatum { ..d, paused_at: None, paused_for: t1 },
      t1,
      [payer_key],
    ),
    d,
    Resume,
  )
}

test reject_clock_in_before_the_pause_time() fail {
  let paused_at = t1 + hour + width
  let d = clocked_out(clocked_in(fresh(), t1), paused_at)
  let lower = t1 + hour - 1
  run(spend_tx(d, clocked_in(d, lower + width), lower, [payee_key]), d, ClockIn)
}

test reject_clock_out_before_clock_in() fail {
  let d = clocked_in(fresh(), t1 + width)
  run(spend_tx(d, clocked_out(d, t1), t1, [payee_key]), d, ClockOut)
}

test reject_payee_pausing_continuous() fail {
  let d = payment_stream(12_000_000_000)
  run(
    spend_tx(
      d,
      PaymentStreamDatum { ..d, paused_at: Some(t1) },
      t1,
      [payee_key],
    ),
    d,
    ClockOut,
  )
}

test reject_top_up_of_clocked() fail {
  let d = worked()
  let new = PaymentStreamDatum {
    ..d,
    asset: VestedAsset { ..d.asset, total: 500_000_000 },
  }
  run(
    Transaction {
      ..spend_tx(d, new, t1 + 4 * hour, [payer_key]),
      outputs: [escrow(id, new)],
    },
    d,
    TopUp,
  )
}

test reject_clock_out_below_paid() fail {
  let d = clocked_in(fresh(), t1)
  let paid_at = t1 + hour
  let paid = PaymentStreamDatum {
    ..d,
    paid_periods: 0,
    paid: earned(d, paid_at),
  }
  let lower = paid_at - 300_000
  run(
    spend_tx(paid, clocked_out(paid, lower), lower, [payee_key]),
    paid,
    ClockOut,
  )
}

test no_payout_due_without_new_work() {
  !payout_due(fresh(), 6 * day) && !payout_due(
    PaymentStreamDatum { ..worked(), paid_periods: 1, paid: 30_000_000 },
    11 * day,
  )
}

test earns_only_while_clocked_in() {
  let d = worked()
  earned(d, t1) == 0 && earned(d, 20 * day) == 30_000_000
}

test forgotten_session_counts_24_hours() {
  earned(clocked_in(fresh(), t1), t1 + 30 * hour) == 240_000_000
}

test clock_in_after_forgotten_session() {
  let d = clocked_in(fresh(), t1)
  let at = t1 + 30 * hour
  let new = clocked_in(clocked_out(d, at), at + width)
  run(spend_tx(d, new, at, [payee_key]), d, ClockIn) && earned(new, at + width) == 240_000_000
}

fn payee_output(pay: Int) -> Output {
  Output {
    address: worked().payee,
    value: assets.from_lovelace(1_500_000) |> assets.add(tusd, "tUSD", pay),
    datum: InlineDatum(id),
    reference_script: None,
  }
}

fn refund_output(
  d: PaymentStreamDatum,
  asset: Int,
  payee_lovelace: Int,
) -> Output {
  Output {
    address: d.refund_to,
    value: assets.from_lovelace(reserve_required(d) - payee_lovelace)
      |> assets.add(tusd, "tUSD", asset),
    datum: InlineDatum(id),
    reference_script: None,
  }
}

fn payout_tx(
  d: PaymentStreamDatum,
  outputs: List<Output>,
  at: Int,
  burn: Bool,
) -> Transaction {
  let redeemer: Data = Payout
  Transaction {
    ..placeholder,
    inputs: [Input { output_reference: escrow_ref, output: escrow(id, d) }],
    outputs,
    mint: if burn {
      assets.from_asset(own, id, -1)
    } else {
      assets.zero
    },
    validity_range: interval.between(at, at + width),
    withdrawals: [Pair(Script(own), 0)],
    redeemers: [Pair(Spend(escrow_ref), redeemer)],
  }
}

fn mid_payout(pay: Int, paid_periods: Int, at: Int) -> Transaction {
  let d = worked()
  payout_tx(
    d,
    [
      payee_output(pay),
      Output {
        address: payment_stream_address(),
        value: assets.from_lovelace(reserve_required(d))
          |> assets.add(tusd, "tUSD", d.asset.total - pay)
          |> assets.add(own, id, 1),
        datum: InlineDatum(PaymentStreamDatum { ..d, paid_periods, paid: pay }),
        reference_script: None,
      },
    ],
    at,
    False,
  )
}

test payout_of_worked_time_after_five_days() {
  payout.validate(mid_payout(30_000_000, 1, 6 * day), own)
}

test reject_payout_within_five_days() fail {
  payout.validate(mid_payout(30_000_000, 0, 4 * day), own)
}

test reject_payout_beyond_worked_time() fail {
  payout.validate(mid_payout(31_000_000, 1, 6 * day), own)
}

test last_payout_returns_unearned() {
  let d = worked()
  payout.validate(
    payout_tx(
      d,
      [payee_output(30_000_000), refund_output(d, 370_000_000, 1_500_000)],
      d.end,
      True,
    ),
    own,
  )
}

test reject_last_payout_keeping_unearned() fail {
  let d = worked()
  payout.validate(
    payout_tx(
      d,
      [payee_output(30_000_000), refund_output(d, 369_000_000, 1_500_000)],
      d.end,
      True,
    ),
    own,
  )
}

test last_payout_with_nothing_earned() {
  let d = fresh()
  payout.validate(
    payout_tx(d, [refund_output(d, 400_000_000, 0)], d.end, True),
    own,
  )
}
