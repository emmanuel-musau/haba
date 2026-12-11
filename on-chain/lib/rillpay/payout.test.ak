use aiken/collection/list
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Address, Script, from_verification_key}
use cardano/assets.{AssetName}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Spend, Transaction,
  placeholder,
}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use rillpay/earned.{earned, payout_period, reserve_required, withdrawable}
use rillpay/fixtures.{ada_stream, box, month, own, stream, stream_address}
use rillpay/payout.{validate}
use rillpay/types.{Payout, StreamDatum}

const day = 86_400_000

/// Day 45 of a monthly stream: the first month has unlocked, the second has not.
const t = 45 * day

const payee_lovelace = 1_500_000

fn active() -> StreamDatum {
  stream(12_000_000_000)
}

fn paying(d: StreamDatum, key: ByteArray) -> StreamDatum {
  StreamDatum { ..d, payee: from_verification_key(key) }
}

fn ref(i: Int) -> OutputReference {
  OutputReference { transaction_id: #"99", output_index: i }
}

fn id(i: Int) -> AssetName {
  bytearray.push(#"ab", i)
}

fn amount(d: StreamDatum, at: Int) -> Int {
  withdrawable(d, at) - d.paid
}

fn next(d: StreamDatum, at: Int) -> StreamDatum {
  StreamDatum {
    ..d,
    paid_periods: payout_period(d, at),
    paid: d.paid + amount(d, at),
  }
}

fn payee_output(i: Int, d: StreamDatum, pay: Int, lovelace: Int) -> Output {
  let VestedAsset { policy, name, .. } = d.asset
  Output {
    address: d.payee,
    value: assets.from_lovelace(lovelace) |> assets.add(policy, name, pay),
    datum: InlineDatum(id(i)),
    reference_script: None,
  }
}

/// The continuing box after paying `amount` at `at`, `drop` lovelace lighter.
fn continuing(i: Int, d: StreamDatum, at: Int, drop: Int) -> Output {
  let new = next(d, at)
  let VestedAsset { policy, name, total } = d.asset
  let (unpaid_lovelace, asset_left) = if policy == "" {
    (total - d.paid, 0)
  } else {
    (0, total - new.paid)
  }
  Output {
    address: stream_address(),
    value: assets.from_lovelace(reserve_required(d) + unpaid_lovelace - drop)
      |> assets.add(policy, name, asset_left)
      |> assets.add(own, id(i), 1),
    datum: InlineDatum(new),
    reference_script: None,
  }
}

fn payout_tx(
  streams: List<StreamDatum>,
  outputs: List<Output>,
  at: Int,
) -> Transaction {
  let payout: Data = Payout
  Transaction {
    ..placeholder,
    inputs: list.indexed_map(
      streams,
      fn(i, d) { Input { output_reference: ref(i), output: box(id(i), d) } },
    ),
    outputs,
    validity_range: interval.between(at, at + 600_000),
    withdrawals: [Pair(Script(own), 0)],
    redeemers: list.indexed_map(
      streams,
      fn(i, _) { Pair(Spend(ref(i)), payout) },
    ),
  }
}

/// A valid payout of each stream at `at`, with `tip` lovelace from each box going to the submitter.
fn valid(streams: List<StreamDatum>, at: Int, tip: Int) -> Transaction {
  payout_tx(
    streams,
    list.concat(
      list.indexed_map(
        streams,
        fn(i, d) { payee_output(i, d, amount(d, at), payee_lovelace) },
      ),
      list.indexed_map(
        streams,
        fn(i, d) { continuing(i, d, at, payee_lovelace + tip) },
      ),
    ),
    at,
  )
}

fn run(tx: Transaction) -> Bool {
  validate(tx, own)
}

/// `valid([active()], t, 0)` with its payee output replaced.
fn with_payee(payee: Output) -> Transaction {
  payout_tx([active()], [payee, continuing(0, active(), t, payee_lovelace)], t)
}

/// `valid([active()], t, 0)` with its continuing output replaced.
fn with_continuing(output: Output) -> Transaction {
  payout_tx(
    [active()],
    [payee_output(0, active(), amount(active(), t), payee_lovelace), output],
    t,
  )
}

test pay_one_stream() {
  run(valid([active()], t, 0))
}

test pay_three_payees() {
  run(
    valid(
      [active(), paying(active(), #"01"), paying(stream(6_000_000_000), #"02")],
      t,
      0,
    ),
  )
}

test pay_two_streams_of_one_payee() {
  run(valid([active(), stream(6_000_000_000)], t, 0))
}

test pay_with_tip() {
  run(valid([active(), stream(6_000_000_000)], t, 100_000))
}

test pay_during_pause_for_a_period_before_it() {
  run(valid([StreamDatum { ..active(), paused_at: Some(40 * day) }], t, 0))
}

test pay_at_period_boundary() {
  run(valid([active()], month, 0))
}

test pay_ada_stream_above_output_cap() {
  let d = ada_stream(120_000_000)
  let pay = amount(d, t)
  payout_tx([d], [payee_output(0, d, 0, pay), continuing(0, d, t, pay)], t)
    |> run
}

fn closing() -> StreamDatum {
  StreamDatum { ..active(), paid_periods: 11, paid: 11_000_000_000 }
}

fn final_tx(to_payee: Int, refund_to: Address, burn: Int) -> Transaction {
  let d = closing()
  let at = 12 * month
  Transaction {
    ..payout_tx(
      [d],
      [
        payee_output(0, d, to_payee, payee_lovelace),
        Output {
          address: refund_to,
          value: assets.from_lovelace(reserve_required(d) - payee_lovelace),
          datum: InlineDatum(id(0)),
          reference_script: None,
        },
      ],
      at,
    ),
    mint: assets.from_asset(own, id(0), burn),
  }
}

test final_payout_closes_stream() {
  run(final_tx(1_000_000_000, closing().refund_to, -1))
}

test reject_final_paying_one_under() fail {
  run(final_tx(999_999_999, closing().refund_to, -1))
}

test reject_final_refund_elsewhere() fail {
  run(final_tx(1_000_000_000, from_verification_key(#"02"), -1))
}

test reject_final_without_burn() fail {
  run(final_tx(1_000_000_000, closing().refund_to, 0))
}

test reject_final_tip_above_cap() fail {
  let tx = final_tx(1_000_000_000, closing().refund_to, -1)
  expect [payee, refund] = tx.outputs
  run(
    Transaction {
      ..tx,
      outputs: [
        payee,
        Output { ..refund, value: assets.add(refund.value, "", "", -100_001) },
      ],
    },
  )
}

test ignore_other_scripts_inputs() {
  let tx = valid([active()], t, 0)
  let other = OutputReference { transaction_id: #"98", output_index: 0 }
  let payout: Data = Payout
  run(
    Transaction {
      ..tx,
      inputs: [
        Input {
          output_reference: other,
          output: Output {
            ..box(id(0), active()),
            address: Address {
              payment_credential: Script(#"02"),
              stake_credential: None,
            },
          },
        },
        ..tx.inputs
      ],
      redeemers: [Pair(Spend(other), payout), ..tx.redeemers],
    },
  )
}

test reject_payout_before_interval() fail {
  let d = StreamDatum { ..stream(30_000_000), end: 30 * day, step: 1000 }
  let at = 3 * day
  payout_tx(
    [d],
    [payee_output(0, d, amount(d, at), payee_lovelace), continuing(0, d, at, 0)],
    at,
  )
    |> run
}

test reject_zero_payout() fail {
  run(valid([stream(5)], t, 0))
}

test reject_continuing_short_of_asset() fail {
  let output = continuing(0, active(), t, payee_lovelace)
  run(
    with_continuing(
      Output {
        ..output,
        value: assets.add(output.value, fixtures.tusd, "tUSD", -1),
      },
    ),
  )
}

test reject_ada_paying_one_under() fail {
  let d = ada_stream(120_000_000)
  let pay = amount(d, t) - 1
  payout_tx([d], [payee_output(0, d, 0, pay), continuing(0, d, t, pay)], t)
    |> run
}

test reject_paying_one_over() fail {
  run(
    with_payee(
      payee_output(0, active(), amount(active(), t) + 1, payee_lovelace),
    ),
  )
}

test reject_paying_one_under() fail {
  run(
    with_payee(
      payee_output(0, active(), amount(active(), t) - 1, payee_lovelace),
    ),
  )
}

test reject_paying_earned_before_unlock() fail {
  run(
    with_payee(payee_output(0, active(), earned(active(), t), payee_lovelace)),
  )
}

test reject_second_payout_in_one_interval() fail {
  run(valid([next(active(), t)], t + day, 0))
}

test reject_payout_without_setting_paid_periods() fail {
  let output = continuing(0, active(), t, payee_lovelace)
  run(
    with_continuing(
      Output {
        ..output,
        datum: InlineDatum(StreamDatum { ..next(active(), t), paid_periods: 0 }),
      },
    ),
  )
}

test reject_tip_above_cap() fail {
  run(valid([active()], t, 100_001))
}

test reject_paying_another_address() fail {
  let payee = payee_output(0, active(), amount(active(), t), payee_lovelace)
  run(with_payee(Output { ..payee, address: from_verification_key(#"02") }))
}

test reject_payee_output_without_tag() fail {
  let payee = payee_output(0, active(), amount(active(), t), payee_lovelace)
  run(with_payee(Output { ..payee, datum: NoDatum }))
}

test reject_one_output_for_two_streams() fail {
  let streams = [active(), active()]
  let pay = amount(active(), t)
  payout_tx(
    streams,
    [
      payee_output(0, active(), 2 * pay, payee_lovelace),
      continuing(0, active(), t, payee_lovelace),
      continuing(1, active(), t, 0),
    ],
    t,
  )
    |> run
}

test reject_continuing_with_changed_datum() fail {
  let output = continuing(0, active(), t, payee_lovelace)
  run(
    with_continuing(
      Output {
        ..output,
        datum: InlineDatum(
          StreamDatum {
            ..next(active(), t),
            payee: from_verification_key(#"02"),
          },
        ),
      },
    ),
  )
}

test reject_draining_reserve_through_payee() fail {
  let drain = 2_000_001
  payout_tx(
    [active()],
    [
      payee_output(0, active(), amount(active(), t), drain),
      continuing(0, active(), t, drain),
    ],
    t,
  )
    |> run
}

test reject_ada_payee_above_pay_and_cap() fail {
  let d = ada_stream(120_000_000)
  let pay = amount(d, t) + 2_000_001
  payout_tx([d], [payee_output(0, d, 0, pay), continuing(0, d, t, pay)], t)
    |> run
}

test reject_box_paying_fee() fail {
  run(with_continuing(continuing(0, active(), t, payee_lovelace + 200_000)))
}

test reject_input_without_token() fail {
  let tx = valid([active()], t, 0)
  expect [Input { output_reference, output }] = tx.inputs
  run(
    Transaction {
      ..tx,
      inputs: [
        Input {
          output_reference,
          output: Output {
            ..output,
            value: assets.add(output.value, own, id(0), -1),
          },
        },
      ],
    },
  )
}

test reject_withdrawal_without_payouts() fail {
  run(Transaction { ..valid([active()], t, 0), redeemers: [] })
}

test reject_one_stream_paying_from_anothers_reserve() fail {
  let a = active()
  let b = stream(6_000_000_000)
  let at = 75 * day
  let moved = 1_000_000
  payout_tx(
    [a, b],
    [
      payee_output(0, a, amount(a, at), payee_lovelace),
      payee_output(1, b, amount(b, at), payee_lovelace),
      continuing(0, a, at, payee_lovelace + moved),
      continuing(1, b, at, payee_lovelace - moved),
    ],
    at,
  )
    |> run
}
