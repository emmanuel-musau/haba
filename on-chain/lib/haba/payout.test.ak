use aiken/collection/list
use aiken/fuzz
use aiken/interval
use aiken/math
use aiken/primitive/bytearray
use cardano/address.{Address, Inline, Script, from_verification_key}
use cardano/assets.{AssetName}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Spend, Transaction,
  placeholder,
}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use haba/constants.{agent_fee_lovelace, max_output_lovelace}
use haba/earned.{earned, payout_due, payout_period, reserve_required, vested}
use haba/fixtures.{
  ada_payment_stream, escrow, month, own, payment_stream, payment_stream_address,
}
use haba/payout.{validate}
use haba/spend
use haba/types.{Pause, PaymentStreamDatum, Payout, Resume, SpendRedeemer}

const day = 86_400_000

/// Day 45 of a monthly payment stream: the first month has vested, the second has not.
const t = 45 * day

const payee_lovelace = 1_500_000

fn active() -> PaymentStreamDatum {
  payment_stream(12_000_000_000)
}

fn paying(d: PaymentStreamDatum, key: ByteArray) -> PaymentStreamDatum {
  PaymentStreamDatum { ..d, payee: from_verification_key(key) }
}

fn ref(i: Int) -> OutputReference {
  OutputReference { transaction_id: #"99", output_index: i }
}

fn id(i: Int) -> AssetName {
  bytearray.push(#"ab", i)
}

fn amount(d: PaymentStreamDatum, at: Int) -> Int {
  vested(d, at) - d.paid
}

fn next(d: PaymentStreamDatum, at: Int) -> PaymentStreamDatum {
  PaymentStreamDatum {
    ..d,
    paid_periods: payout_period(d, at),
    paid: d.paid + amount(d, at),
  }
}

fn payee_output(
  i: Int,
  d: PaymentStreamDatum,
  pay: Int,
  lovelace: Int,
) -> Output {
  let VestedAsset { policy, name, .. } = d.asset
  Output {
    address: d.payee,
    value: assets.from_lovelace(lovelace) |> assets.add(policy, name, pay),
    datum: InlineDatum(id(i)),
    reference_script: None,
  }
}

/// The continuing escrow after paying `amount` at `at`, `drop` lovelace lighter.
fn continuing(i: Int, d: PaymentStreamDatum, at: Int, drop: Int) -> Output {
  let new = next(d, at)
  let VestedAsset { policy, name, total } = d.asset
  let (unpaid_lovelace, asset_left) = if policy == "" {
    (total - d.paid, 0)
  } else {
    (0, total - new.paid)
  }
  Output {
    address: payment_stream_address(),
    value: assets.from_lovelace(reserve_required(d) + unpaid_lovelace - drop)
      |> assets.add(policy, name, asset_left)
      |> assets.add(own, id(i), 1),
    datum: InlineDatum(new),
    reference_script: None,
  }
}

fn payout_tx(
  payment_streams: List<PaymentStreamDatum>,
  outputs: List<Output>,
  at: Int,
) -> Transaction {
  let payout: Data = Payout
  Transaction {
    ..placeholder,
    inputs: list.indexed_map(
      payment_streams,
      fn(i, d) { Input { output_reference: ref(i), output: escrow(id(i), d) } },
    ),
    outputs,
    validity_range: interval.between(at, at + 600_000),
    withdrawals: [Pair(Script(own), 0)],
    redeemers: list.indexed_map(
      payment_streams,
      fn(i, _) { Pair(Spend(ref(i)), payout) },
    ),
  }
}

/// A valid payout of each payment stream at `at`, with `agent_fee` lovelace from each escrow going to the payout agent.
fn valid(
  payment_streams: List<PaymentStreamDatum>,
  at: Int,
  agent_fee: Int,
) -> Transaction {
  payout_tx(
    payment_streams,
    list.concat(
      list.indexed_map(
        payment_streams,
        fn(i, d) { payee_output(i, d, amount(d, at), payee_lovelace) },
      ),
      list.indexed_map(
        payment_streams,
        fn(i, d) { continuing(i, d, at, payee_lovelace + agent_fee) },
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

test pay_one_payment_stream() {
  run(valid([active()], t, 0))
}

test pay_three_payees() {
  run(
    valid(
      [
        active(),
        paying(active(), #"01"),
        paying(payment_stream(6_000_000_000), #"02"),
      ],
      t,
      0,
    ),
  )
}

test pay_two_payment_streams_of_one_payee() {
  run(valid([active(), payment_stream(6_000_000_000)], t, 0))
}

test pay_with_agent_fee() {
  run(valid([active(), payment_stream(6_000_000_000)], t, agent_fee_lovelace))
}

test pay_during_pause_for_a_period_before_it() {
  run(
    valid([PaymentStreamDatum { ..active(), paused_at: Some(40 * day) }], t, 0),
  )
}

test pay_at_period_boundary() {
  run(valid([active()], month, 0))
}

test pay_ada_payment_stream_above_output_cap() {
  let d = ada_payment_stream(120_000_000)
  let pay = amount(d, t)
  payout_tx([d], [payee_output(0, d, 0, pay), continuing(0, d, t, pay)], t)
    |> run
}

fn closing() -> PaymentStreamDatum {
  PaymentStreamDatum { ..active(), paid_periods: 11, paid: 11_000_000_000 }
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

test final_payout_closes_payment_stream() {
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

test reject_final_agent_fee_above_cap() fail {
  let tx = final_tx(1_000_000_000, closing().refund_to, -1)
  expect [payee, refund] = tx.outputs
  run(
    Transaction {
      ..tx,
      outputs: [
        payee,
        Output { ..refund, value: assets.add(refund.value, "", "", -(agent_fee_lovelace + 1)) },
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
            ..escrow(id(0), active()),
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
  let d = PaymentStreamDatum {
    ..payment_stream(30_000_000),
    end: 30 * day,
    pay_period: 1000,
  }
  let at = 3 * day
  payout_tx(
    [d],
    [payee_output(0, d, amount(d, at), payee_lovelace), continuing(0, d, at, 0)],
    at,
  )
    |> run
}

test reject_zero_payout() fail {
  run(valid([payment_stream(5)], t, 0))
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
  let d = ada_payment_stream(120_000_000)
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
        datum: InlineDatum(
          PaymentStreamDatum { ..next(active(), t), paid_periods: 0 },
        ),
      },
    ),
  )
}

test reject_agent_fee_above_cap() fail {
  run(valid([active()], t, agent_fee_lovelace + 1))
}

test reject_paying_another_address() fail {
  let payee = payee_output(0, active(), amount(active(), t), payee_lovelace)
  run(with_payee(Output { ..payee, address: from_verification_key(#"02") }))
}

test reject_payee_output_without_tag() fail {
  let payee = payee_output(0, active(), amount(active(), t), payee_lovelace)
  run(with_payee(Output { ..payee, datum: NoDatum }))
}

test reject_one_output_for_two_payment_streams() fail {
  let payment_streams = [active(), active()]
  let pay = amount(active(), t)
  payout_tx(
    payment_streams,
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
          PaymentStreamDatum {
            ..next(active(), t),
            payee: from_verification_key(#"02"),
          },
        ),
      },
    ),
  )
}

test reject_draining_reserve_through_payee() fail {
  let drain = max_output_lovelace + 1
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
  let d = ada_payment_stream(120_000_000)
  let pay = amount(d, t) + max_output_lovelace + 1
  payout_tx([d], [payee_output(0, d, 0, pay), continuing(0, d, t, pay)], t)
    |> run
}

test reject_escrow_paying_fee() fail {
  run(with_continuing(continuing(0, active(), t, payee_lovelace + agent_fee_lovelace + 1)))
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

test reject_one_payment_stream_paying_from_anothers_reserve() fail {
  let a = active()
  let b = payment_stream(6_000_000_000)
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

test attack_payout_open_upper_bound() fail {
  run(
    Transaction { ..valid([active()], t, 0), validity_range: interval.after(t) },
  )
}

test attack_payout_sending_token_to_attacker() fail {
  let output = continuing(0, active(), t, payee_lovelace)
  run(
    with_continuing(Output { ..output, address: from_verification_key(#"02") }),
  )
}

test attack_payout_swapping_stake() fail {
  let output = continuing(0, active(), t, payee_lovelace)
  run(
    with_continuing(
      Output {
        ..output,
        address: Address {
          ..output.address,
          stake_credential: Some(Inline(Script(#"02"))),
        },
      },
    ),
  )
}

/// A payment stream's escrow over its life: `open` turns false after the final payout.
type Life {
  datum: PaymentStreamDatum,
  lovelace: Int,
  now: Int,
  open: Bool,
}

fn live_escrow(life: Life) -> Output {
  let d = life.datum
  Output {
    address: payment_stream_address(),
    value: assets.from_lovelace(life.lovelace)
      |> assets.add(d.asset.policy, d.asset.name, d.asset.total - d.paid)
      |> assets.add(own, id(0), 1),
    datum: InlineDatum(d),
    reference_script: None,
  }
}

fn act(
  life: Life,
  redeemer: SpendRedeemer,
  next: PaymentStreamDatum,
  at: Int,
) -> Life {
  let after = Life { ..life, datum: next, now: at }
  let tx = Transaction {
    ..placeholder,
    inputs: [Input { output_reference: ref(0), output: live_escrow(life) }],
    outputs: [live_escrow(after)],
    validity_range: interval.between(at, at + 600_000),
    extra_signatories: [fixtures.payer_key],
  }
  expect spend.validate(tx, ref(0), life.datum, redeemer)
  after
}

fn pay_out(life: Life, at: Int) -> Life {
  let d = life.datum
  let pay = amount(d, at)
  if !payout_due(d, at) || pay <= 0 {
    Life { ..life, now: at }
  } else {
    let payee = payee_output(0, d, pay, payee_lovelace)
    if d.paid + pay == d.asset.total {
      let refund = Output {
        address: d.refund_to,
        value: assets.from_lovelace(life.lovelace - payee_lovelace),
        datum: InlineDatum(id(0)),
        reference_script: None,
      }
      let tx = Transaction {
        ..payout_tx([d], [payee, refund], at),
        inputs: [Input { output_reference: ref(0), output: live_escrow(life) }],
        mint: assets.from_asset(own, id(0), -1),
      }
      expect run(tx)
      Life { datum: next(d, at), lovelace: 0, now: at, open: False }
    } else {
      let after = Life {
        ..life,
        datum: next(d, at),
        lovelace: life.lovelace - payee_lovelace,
        now: at,
      }
      let tx = Transaction {
        ..payout_tx([d], [payee, live_escrow(after)], at),
        inputs: [Input { output_reference: ref(0), output: live_escrow(life) }],
      }
      expect run(tx)
      after
    }
  }
}

fn resume_at(life: Life, at: Int) -> Life {
  let d = life.datum
  expect Some(paused_at) = d.paused_at
  let added = math.max(0, at - math.max(paused_at, d.start + d.paused_for))
  act(
    life,
    Resume,
    PaymentStreamDatum {
      ..d,
      paused_at: None,
      paused_for: d.paused_for + added,
    },
    at,
  )
}

fn advance(life: Life, action: (Int, Int)) -> Life {
  let (kind, gap) = action
  let at = life.now + gap * day
  if !life.open {
    life
  } else if kind == 0 {
    when life.datum.paused_at is {
      None ->
        act(
          life,
          Pause,
          PaymentStreamDatum { ..life.datum, paused_at: Some(at + 600_000) },
          at,
        )
      Some(_) -> life
    }
  } else if kind == 1 {
    when life.datum.paused_at is {
      Some(_) -> resume_at(life, at)
      None -> life
    }
  } else {
    pay_out(life, at)
  }
}

/// Any sequence of pause, resume and payout that the handlers accept never pays
/// more than `total`, and a payout after `end + paused_for` pays exactly `total`.
test prop_paid_reaches_total(
  actions via fuzz.list_between(
    fuzz.both(fuzz.int_between(0, 2), fuzz.int_between(1, 60)),
    0,
    12,
  ),
) {
  let d = active()
  let start = Life {
    datum: d,
    lovelace: reserve_required(d),
    now: 0,
    open: True,
  }
  let lived = list.foldl(
    actions,
    start,
    fn(action, life) {
      let after = advance(life, action)
      expect after.datum.paid <= after.datum.asset.total
      after
    },
  )
  let running = if lived.open && lived.datum.paused_at != None {
    resume_at(lived, lived.now + day)
  } else {
    lived
  }
  let finished = if running.open {
    pay_out(
      running,
      math.max(running.now + day, running.datum.end + running.datum.paused_for),
    )
  } else {
    running
  }
  !finished.open && finished.datum.paid == finished.datum.asset.total
}
