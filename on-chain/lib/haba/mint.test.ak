use aiken/collection/list
use cardano/address.{from_verification_key}
use cardano/assets.{Assets}
use cardano/transaction.{
  DatumHash, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use haba/earned.{payment_stream_id}
use haba/fixtures.{
  ada_payment_stream, clocked_payment_stream, hour, month, own, payer_key,
  payment_stream, settings_name, settings_policy, tusd,
}
use haba/mint.{close, create}
use haba/types.{Clocked, FeeConfig, PaymentStreamDatum}

const seed = OutputReference { transaction_id: #"55", output_index: 0 }

const treasury =
  from_verification_key(
    #"66666666666666666666666666666666666666666666666666666666",
  )

const fee_bps = 50

fn escrow(i: Int, d: PaymentStreamDatum) -> Output {
  fixtures.escrow(payment_stream_id(seed, i), d)
}

fn ids(n: Int) -> Assets {
  list.foldl(
    list.range(0, n - 1),
    assets.zero,
    fn(i, minted) { assets.add(minted, own, payment_stream_id(seed, i), 1) },
  )
}

fn settings(bps: Int) -> Input {
  let current: Data = FeeConfig { fee_bps: bps, treasury }
  Input {
    output_reference: OutputReference { transaction_id: #"77", output_index: 0 },
    output: Output {
      address: from_verification_key(payer_key),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(settings_policy, settings_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

fn fee_output(policy: ByteArray, name: ByteArray, fee: Int) -> Output {
  Output {
    address: treasury,
    value: assets.from_lovelace(2_000_000) |> assets.add(policy, name, fee),
    datum: NoDatum,
    reference_script: None,
  }
}

fn tx(escrows: List<Output>, minted: Assets, fee: Output) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: seed,
        output: Output {
          address: from_verification_key(payer_key),
          value: assets.from_lovelace(100_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
    reference_inputs: [settings(fee_bps)],
    outputs: list.concat(escrows, [fee]),
    mint: minted,
    extra_signatories: [payer_key],
  }
}

fn valid(datums: List<PaymentStreamDatum>) -> Transaction {
  let total = list.foldl(datums, 0, fn(d, sum) { sum + d.asset.total })
  expect [first, ..] = datums
  tx(
    list.indexed_map(datums, fn(i, d) { escrow(i, d) }),
    ids(list.length(datums)),
    fee_output(first.asset.policy, first.asset.name, total * fee_bps / 10_000),
  )
}

fn run(t: Transaction) -> Bool {
  create(t, own, seed, settings_policy, settings_name)
}

fn single(d: PaymentStreamDatum) -> Transaction {
  tx([escrow(0, d)], ids(1), fee_output(tusd, "tUSD", 60_000_000))
}

test create_one() {
  run(valid([payment_stream(12_000_000_000)]))
}

test create_batch_of_three() {
  run(
    valid(
      [
        payment_stream(12_000_000_000),
        payment_stream(6_000_000_000),
        payment_stream(1_000_000),
      ],
    ),
  )
}

test create_ada_payment_stream() {
  run(valid([ada_payment_stream(500_000_000)]))
}

test create_clocked_payment_stream() {
  run(valid([clocked_payment_stream(400_000_000)]))
}

test reject_clocked_created_clocked_in() fail {
  run(
    valid(
      [
        PaymentStreamDatum {
          ..clocked_payment_stream(400_000_000),
          paused_at: None,
          kind: Clocked { work_ms: 40 * hour, clocked_in_at: Some(0) },
        },
      ],
    ),
  )
}

test reject_clocked_work_beyond_window() fail {
  let d = clocked_payment_stream(400_000_000)
  run(
    valid(
      [
        PaymentStreamDatum {
          ..d,
          kind: Clocked { work_ms: d.end - d.start + 1, clocked_in_at: None },
        },
      ],
    ),
  )
}

test reject_seed_not_spent() fail {
  run(Transaction { ..valid([payment_stream(12_000_000_000)]), inputs: [] })
}

test reject_wrong_name() fail {
  let b = escrow(0, payment_stream(12_000_000_000))
  let wrong = payment_stream_id(seed, 1)
  run(
    tx(
      [
        Output {
          ..b,
          value: assets.from_lovelace(assets.lovelace_of(b.value))
            |> assets.add(tusd, "tUSD", 12_000_000_000)
            |> assets.add(own, wrong, 1),
        },
      ],
      assets.from_asset(own, wrong, 1),
      fee_output(tusd, "tUSD", 60_000_000),
    ),
  )
}

test reject_quantity_two() fail {
  let b = escrow(0, payment_stream(12_000_000_000))
  run(
    tx(
      [
        Output {
          ..b,
          value: assets.add(b.value, own, payment_stream_id(seed, 0), 1),
        },
      ],
      assets.add(ids(1), own, payment_stream_id(seed, 0), 1),
      fee_output(tusd, "tUSD", 60_000_000),
    ),
  )
}

test reject_token_outside_payment_stream_address() fail {
  let b = escrow(0, payment_stream(12_000_000_000))
  run(
    tx(
      [Output { ..b, address: from_verification_key(payer_key) }],
      ids(1),
      fee_output(tusd, "tUSD", 60_000_000),
    ),
  )
}

test reject_payer_not_signed() fail {
  run(
    Transaction {
      ..valid([payment_stream(12_000_000_000)]),
      extra_signatories: [],
    },
  )
}

test reject_reference_script() fail {
  let b = escrow(0, payment_stream(12_000_000_000))
  run(
    tx(
      [Output { ..b, reference_script: Some(#"99") }],
      ids(1),
      fee_output(tusd, "tUSD", 60_000_000),
    ),
  )
}

test reject_datum_hash() fail {
  let b = escrow(0, payment_stream(12_000_000_000))
  run(
    tx(
      [Output { ..b, datum: DatumHash(#"88") }],
      ids(1),
      fee_output(tusd, "tUSD", 60_000_000),
    ),
  )
}

test reject_paid_periods_not_zero() fail {
  run(
    single(
      PaymentStreamDatum { ..payment_stream(12_000_000_000), paid_periods: 1 },
    ),
  )
}

test reject_paid_not_zero() fail {
  run(single(PaymentStreamDatum { ..payment_stream(12_000_000_000), paid: 1 }))
}

test reject_created_paused() fail {
  run(
    single(
      PaymentStreamDatum {
        ..payment_stream(12_000_000_000),
        paused_at: Some(0),
      },
    ),
  )
}

test reject_paused_for_above_zero() fail {
  run(
    single(
      PaymentStreamDatum { ..payment_stream(12_000_000_000), paused_for: 1 },
    ),
  )
}

test reject_reserve_one_below() fail {
  let b = escrow(0, payment_stream(12_000_000_000))
  run(
    tx(
      [Output { ..b, value: assets.add(b.value, "", "", -1) }],
      ids(1),
      fee_output(tusd, "tUSD", 60_000_000),
    ),
  )
}

test reject_start_not_before_end() fail {
  run(
    single(
      PaymentStreamDatum { ..payment_stream(12_000_000_000), start: 12 * month },
    ),
  )
}

test reject_pay_period_zero() fail {
  run(
    single(
      PaymentStreamDatum { ..payment_stream(12_000_000_000), pay_period: 0 },
    ),
  )
}

test reject_pay_period_above_length() fail {
  run(
    single(
      PaymentStreamDatum {
        ..payment_stream(12_000_000_000),
        pay_period: 12 * month + 1,
      },
    ),
  )
}

test reject_extra_token() fail {
  let b = escrow(0, payment_stream(12_000_000_000))
  run(
    tx(
      [Output { ..b, value: assets.add(b.value, tusd, "other", 1) }],
      ids(1),
      fee_output(tusd, "tUSD", 60_000_000),
    ),
  )
}

test reject_mixed_assets() fail {
  run(valid([payment_stream(12_000_000_000), ada_payment_stream(500_000_000)]))
}

test reject_fee_short_by_one() fail {
  run(
    tx(
      [escrow(0, payment_stream(12_000_000_000))],
      ids(1),
      fee_output(tusd, "tUSD", 59_999_999),
    ),
  )
}

test reject_fee_bps_above_max() fail {
  run(
    Transaction {
      ..tx(
        [escrow(0, payment_stream(12_000_000_000))],
        ids(1),
        fee_output(tusd, "tUSD", 12_000_000_000),
      ),
      reference_inputs: [settings(101)],
    },
  )
}

test close_burns() {
  close(Transaction { ..placeholder, mint: assets.negate(ids(2)) }, own)
}

test reject_close_minting() fail {
  close(Transaction { ..placeholder, mint: ids(1) }, own)
}

test attack_create_without_treasury_output() fail {
  let d = payment_stream(12_000_000_000)
  run(Transaction { ..valid([d]), outputs: [escrow(0, d)] })
}

test attack_create_with_foreign_settings() fail {
  let genuine = settings(fee_bps)
  let forged = Input {
    ..genuine,
    output: Output {
      ..genuine.output,
      value: assets.from_lovelace(2_000_000)
        |> assets.add(tusd, settings_name, 1),
    },
  }
  run(
    Transaction {
      ..valid([payment_stream(12_000_000_000)]),
      reference_inputs: [forged],
    },
  )
}

test attack_create_escrow_holding_two_ids() fail {
  let a = payment_stream(12_000_000_000)
  let b = payment_stream(6_000_000_000)
  let first = escrow(0, a)
  let second = escrow(1, b)
  tx(
    [
      Output {
        ..first,
        value: assets.add(first.value, own, payment_stream_id(seed, 1), 1),
      },
      Output {
        ..second,
        value: assets.add(second.value, own, payment_stream_id(seed, 1), -1),
      },
    ],
    ids(2),
    fee_output(tusd, "tUSD", 120_000_000),
  )
    |> run
}
