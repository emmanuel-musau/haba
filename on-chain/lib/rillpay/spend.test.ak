use aiken/collection/list
use aiken/interval
use cardano/address.{
  Address, Inline, Script, VerificationKey, from_verification_key,
}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use rillpay/constants.{max_output_lovelace}
use rillpay/earned.{earned, reserve_required, withdrawable}
use rillpay/fixtures.{
  ada_stream, box, month, own, payee_key, payer_key, stream, tusd,
}
use rillpay/spend.{validate}
use rillpay/types.{
  Cancel, Pause, Payout, Resume, SpendRedeemer, StreamDatum, TopUp,
}

const id = #"abcd"

const box_ref = OutputReference { transaction_id: #"99", output_index: 0 }

const guardian_key = #"88888888888888888888888888888888888888888888888888888888"

const day = 86_400_000

/// Day 45 of a monthly stream: mid-way through the second period.
const t = 45 * day

const upper = t + 600_000

fn active() -> StreamDatum {
  stream(12_000_000_000)
}

fn tx(
  d: StreamDatum,
  outputs: List<Output>,
  signers: List<ByteArray>,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [Input { output_reference: box_ref, output: box(id, d) }],
    outputs,
    validity_range: interval.between(t, upper),
    extra_signatories: signers,
  }
}

fn run(tx: Transaction, d: StreamDatum, redeemer: SpendRedeemer) -> Bool {
  validate(tx, box_ref, d, redeemer)
}

fn continuing(d: StreamDatum, new: StreamDatum) -> Output {
  Output { ..box(id, d), datum: InlineDatum(new) }
}

fn paused(d: StreamDatum) -> StreamDatum {
  StreamDatum { ..d, paused_at: Some(upper) }
}

fn pause_tx(d: StreamDatum, signers: List<ByteArray>) -> Transaction {
  tx(d, [continuing(d, paused(d))], signers)
}

test pause_by_payer() {
  run(pause_tx(active(), [payer_key]), active(), Pause)
}

test pause_by_script_guardian() {
  let guardian = Script(guardian_key)
  let d = StreamDatum { ..active(), guardian: Some(guardian) }
  run(
    Transaction { ..pause_tx(d, []), withdrawals: [Pair(guardian, 0)] },
    d,
    Pause,
  )
}

test reject_pause_unsigned() fail {
  run(pause_tx(active(), []), active(), Pause)
}

test reject_pause_twice() fail {
  let d = StreamDatum { ..active(), paused_at: Some(t - day) }
  run(tx(d, [continuing(d, paused(d))], [payer_key]), d, Pause)
}

test reject_pause_changing_payee() fail {
  let d = active()
  let new = StreamDatum { ..paused(d), payee: from_verification_key(payer_key) }
  run(tx(d, [continuing(d, new)], [payer_key]), d, Pause)
}

test reject_pause_moving_stake() fail {
  let d = active()
  let output = continuing(d, paused(d))
  let moved = Output {
    ..output,
    address: Address {
      ..output.address,
      stake_credential: Some(Inline(VerificationKey(payer_key))),
    },
  }
  run(tx(d, [moved], [payer_key]), d, Pause)
}

test reject_pause_taking_value() fail {
  let d = active()
  let output = continuing(d, paused(d))
  run(
    tx(
      d,
      [Output { ..output, value: assets.add(output.value, tusd, "tUSD", -1) }],
      [payer_key],
    ),
    d,
    Pause,
  )
}

test reject_validity_too_wide() fail {
  run(
    Transaction {
      ..pause_tx(active(), [payer_key]),
      validity_range: interval.between(t, t + 600_001),
    },
    active(),
    Pause,
  )
}

test reject_open_ended_validity() fail {
  run(
    Transaction {
      ..pause_tx(active(), [payer_key]),
      validity_range: interval.after(t),
    },
    active(),
    Pause,
  )
}

test resume_by_guardian() {
  let d = StreamDatum {
    ..active(),
    guardian: Some(VerificationKey(guardian_key)),
    paused_at: Some(30 * day),
  }
  let new = StreamDatum { ..d, paused_at: None, paused_for: t - 30 * day }
  run(tx(d, [continuing(d, new)], [guardian_key]), d, Resume)
}

test resume_after_pausing_before_start() {
  let d = StreamDatum {
    ..active(),
    start: t - day,
    end: t - day + 12 * month,
    paused_at: Some(t - 3 * day),
  }
  let new = StreamDatum { ..d, paused_at: None, paused_for: day }
  run(tx(d, [continuing(d, new)], [payer_key]), d, Resume)
}

test reject_resume_active() fail {
  let d = active()
  run(tx(d, [continuing(d, d)], [payer_key]), d, Resume)
}

test reject_resume_before_pause() fail {
  let d = StreamDatum { ..active(), paused_at: Some(t + day) }
  let new = StreamDatum { ..d, paused_at: None, paused_for: -day }
  run(tx(d, [continuing(d, new)], [payer_key]), d, Resume)
}

fn topped_up(total: Int, end: Int) -> StreamDatum {
  let d = active()
  StreamDatum { ..d, asset: VestedAsset { ..d.asset, total }, end }
}

test top_up_extends() {
  let new = topped_up(18_000_000_000, 18 * month)
  run(tx(active(), [box(id, new)], [payer_key]), active(), TopUp)
}

test reject_top_up_lowering_earned() fail {
  let new = topped_up(12_000_000_001, 18 * month)
  run(tx(active(), [box(id, new)], [payer_key]), active(), TopUp)
}

test reject_top_up_unsigned() fail {
  let new = topped_up(18_000_000_000, 18 * month)
  run(tx(active(), [box(id, new)], []), active(), TopUp)
}

test reject_top_up_changing_payee() fail {
  let new = StreamDatum {
    ..topped_up(18_000_000_000, 18 * month),
    payee: from_verification_key(payer_key),
  }
  run(tx(active(), [box(id, new)], [payer_key]), active(), TopUp)
}

test reject_top_up_lowering_total() fail {
  let d = StreamDatum {
    ..active(),
    start: 60 * day,
    end: 60 * day + 12 * month,
  }
  let new = StreamDatum {
    ..d,
    asset: VestedAsset { ..d.asset, total: 11_000_000_000 },
  }
  run(tx(d, [box(id, new)], [payer_key]), d, TopUp)
}

test reject_top_up_shortening_end() fail {
  let new = topped_up(12_000_000_000, 11 * month)
  run(tx(active(), [box(id, new)], [payer_key]), active(), TopUp)
}

test reject_top_up_without_funds() fail {
  let new = topped_up(18_000_000_000, 18 * month)
  run(
    tx(
      active(),
      [Output { ..box(id, active()), datum: InlineDatum(new) }],
      [payer_key],
    ),
    active(),
    TopUp,
  )
}

const payee_lovelace = 1_500_000

fn tagged(
  address: Address,
  lovelace: Int,
  policy: ByteArray,
  name: ByteArray,
  amount: Int,
) -> Output {
  Output {
    address,
    value: assets.from_lovelace(lovelace) |> assets.add(policy, name, amount),
    datum: InlineDatum(id),
    reference_script: None,
  }
}

fn cancel_tx(
  d: StreamDatum,
  to_payee: Int,
  signers: List<ByteArray>,
) -> Transaction {
  let VestedAsset { policy, name, total } = d.asset
  let box_lovelace = reserve_required(d)
  Transaction {
    ..tx(
      d,
      [
        tagged(d.payee, payee_lovelace, policy, name, to_payee),
        tagged(
          d.refund_to,
          box_lovelace - payee_lovelace,
          policy,
          name,
          total - d.paid - to_payee,
        ),
      ],
      signers,
    ),
    mint: assets.from_asset(own, id, -1),
  }
}

fn owed(d: StreamDatum) -> Int {
  earned(d, upper) - d.paid
}

test cancel_by_payer() {
  run(cancel_tx(active(), owed(active()), [payer_key]), active(), Cancel)
}

test cancel_by_payee() {
  run(cancel_tx(active(), owed(active()), [payee_key]), active(), Cancel)
}

test reject_cancel_paying_one_less() fail {
  run(cancel_tx(active(), owed(active()) - 1, [payer_key]), active(), Cancel)
}

test reject_cancel_paying_whole_periods() fail {
  let d = active()
  run(cancel_tx(d, withdrawable(d, upper) - d.paid, [payer_key]), d, Cancel)
}

test reject_cancel_without_burn() fail {
  run(
    Transaction {
      ..cancel_tx(active(), owed(active()), [payer_key]),
      mint: assets.zero,
    },
    active(),
    Cancel,
  )
}

test reject_cancel_by_another_payee() fail {
  run(cancel_tx(active(), owed(active()), [guardian_key]), active(), Cancel)
}

test reject_cancel_refund_short() fail {
  let d = active()
  let ok = cancel_tx(d, owed(d), [payer_key])
  expect [payee, refund] = ok.outputs
  run(
    Transaction {
      ..ok,
      outputs: [
        payee,
        Output { ..refund, value: assets.add(refund.value, tusd, "tUSD", -1) },
      ],
    },
    d,
    Cancel,
  )
}

test reject_cancel_refund_elsewhere() fail {
  let d = active()
  let ok = cancel_tx(d, owed(d), [payer_key])
  expect [payee, refund] = ok.outputs
  run(
    Transaction {
      ..ok,
      outputs: [
        payee,
        Output { ..refund, address: from_verification_key(guardian_key) },
      ],
    },
    d,
    Cancel,
  )
}

test reject_cancel_refund_missing_reserve() fail {
  let d = active()
  let ok = cancel_tx(d, owed(d), [payer_key])
  expect [payee, refund] = ok.outputs
  run(
    Transaction {
      ..ok,
      outputs: [
        payee,
        Output { ..refund, value: assets.add(refund.value, "", "", -1) },
      ],
    },
    d,
    Cancel,
  )
}

test reject_cancel_paying_another_address() fail {
  let d = active()
  let ok = cancel_tx(d, owed(d), [payer_key])
  expect [payee, refund] = ok.outputs
  run(
    Transaction {
      ..ok,
      outputs: [
        Output { ..payee, address: from_verification_key(guardian_key) },
        refund,
      ],
    },
    d,
    Cancel,
  )
}

fn ada_paid_once() -> StreamDatum {
  StreamDatum {
    ..ada_stream(1_200_000_000),
    paid_periods: 1,
    paid: 100_000_000,
  }
}

fn ada_cancel_tx(to_payee: Int) -> Transaction {
  let d = ada_paid_once()
  let box_lovelace = reserve_required(d) + d.asset.total - d.paid
  Transaction {
    ..tx(
      d,
      [
        tagged(d.payee, to_payee, "", "", 0),
        tagged(d.refund_to, box_lovelace - to_payee, "", "", 0),
      ],
      [payer_key],
    ),
    mint: assets.from_asset(own, id, -1),
  }
}

test cancel_ada_stream_after_a_payout() {
  run(ada_cancel_tx(owed(ada_paid_once())), ada_paid_once(), Cancel)
}

test reject_ada_cancel_payee_taking_reserve() fail {
  run(
    ada_cancel_tx(owed(ada_paid_once()) + max_output_lovelace + 1),
    ada_paid_once(),
    Cancel,
  )
}

test payout_with_withdrawal() {
  run(
    Transaction { ..tx(active(), [], []), withdrawals: [Pair(Script(own), 0)] },
    active(),
    Payout,
  )
}

test reject_payout_without_withdrawal() fail {
  run(tx(active(), [], []), active(), Payout)
}

const other_id = #"abce"

const other_ref = OutputReference { transaction_id: #"99", output_index: 1 }

fn without_token(output: Output) -> Output {
  Output { ..output, value: assets.add(output.value, own, id, -1) }
}

test attack_pause_box_without_token() fail {
  let d = active()
  let ok = pause_tx(d, [payer_key])
  expect [input] = ok.inputs
  expect [output] = ok.outputs
  run(
    Transaction {
      ..ok,
      inputs: [Input { ..input, output: without_token(input.output) }],
      outputs: [without_token(output)],
    },
    d,
    Pause,
  )
}

test attack_pause_box_with_foreign_token() fail {
  let d = active()
  let foreign = fn(output: Output) {
    Output {
      ..without_token(output),
      value: assets.add(without_token(output).value, tusd, id, 1),
    }
  }
  let ok = pause_tx(d, [payer_key])
  expect [input] = ok.inputs
  expect [output] = ok.outputs
  run(
    Transaction {
      ..ok,
      inputs: [Input { ..input, output: foreign(input.output) }],
      outputs: [foreign(output)],
    },
    d,
    Pause,
  )
}

test attack_pause_sending_token_to_attacker() fail {
  let d = active()
  let output = continuing(d, paused(d))
  run(
    tx(
      d,
      [Output { ..output, address: from_verification_key(guardian_key) }],
      [payer_key],
    ),
    d,
    Pause,
  )
}

test attack_resume_changing_payee() fail {
  let d = StreamDatum { ..active(), paused_at: Some(30 * day) }
  let new = StreamDatum {
    ..d,
    paused_at: None,
    paused_for: t - 30 * day,
    payee: from_verification_key(guardian_key),
  }
  run(tx(d, [continuing(d, new)], [payer_key]), d, Resume)
}

test attack_pause_with_another_streams_guardian() fail {
  let a = active()
  let b = StreamDatum {
    ..active(),
    guardian: Some(VerificationKey(guardian_key)),
  }
  let b_box = Output { ..box(other_id, b), datum: InlineDatum(paused(b)) }
  let ok = pause_tx(a, [guardian_key])
  run(
    Transaction {
      ..ok,
      inputs: list.concat(
        ok.inputs,
        [Input { output_reference: other_ref, output: box(other_id, b) }],
      ),
      outputs: list.concat(ok.outputs, [b_box]),
    },
    a,
    Pause,
  )
}

test attack_cancel_two_streams_with_one_set_of_outputs() fail {
  let d = active()
  let ok = cancel_tx(d, owed(d), [payer_key])
  validate(
    Transaction {
      ..ok,
      inputs: list.concat(
        ok.inputs,
        [Input { output_reference: other_ref, output: box(other_id, d) }],
      ),
      mint: assets.add(ok.mint, own, other_id, -1),
    },
    other_ref,
    d,
    Cancel,
  )
}
