use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/math
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use rillpay/box.{holds, is_ada}
use rillpay/constants.{max_output_lovelace}
use rillpay/context.{authorized, bounds}
use rillpay/earned.{earned, withdrawable}
use rillpay/types.{
  Cancel, Pause, Payout, Resume, SpendRedeemer, StreamDatum, TopUp,
}

/// A stream box spent with `redeemer`.
pub fn validate(
  tx: Transaction,
  own_ref: OutputReference,
  datum: StreamDatum,
  redeemer: SpendRedeemer,
) -> Bool {
  expect Some(Input { output: box, .. }) = find_input(tx.inputs, own_ref)
  expect Script(own) = box.address.payment_credential
  when redeemer is {
    Payout -> pairs.has_key(tx.withdrawals, Script(own))
    Pause -> {
      let (_, upper) = bounds(tx)
      and {
        payer_or_guardian(tx, datum),
        datum.paused_at == None,
        unchanged_box(
          tx,
          box,
          own,
          StreamDatum { ..datum, paused_at: Some(upper) },
        ),
      }
    }
    Resume -> {
      let (lower, _) = bounds(tx)
      expect Some(paused_at) = datum.paused_at
      and {
        payer_or_guardian(tx, datum),
        lower >= paused_at,
        unchanged_box(
          tx,
          box,
          own,
          StreamDatum {
            ..datum,
            paused_at: None,
            paused_for: datum.paused_for + math.max(
              0,
              lower - math.max(paused_at, datum.start + datum.paused_for),
            ),
          },
        ),
      }
    }
    TopUp -> top_up(tx, box, own, datum)
    Cancel -> cancel(tx, box, own, datum)
  }
}

fn payer_or_guardian(tx: Transaction, datum: StreamDatum) -> Bool {
  authorized(tx, datum.payer) || when datum.guardian is {
    Some(guardian) -> authorized(tx, guardian)
    None -> False
  }
}

fn own_id(box: Output, own: PolicyId) -> AssetName {
  expect [Pair(id, 1)] = dict.to_pairs(assets.tokens(box.value, own))
  id
}

fn continuing(
  tx: Transaction,
  box: Output,
  own: PolicyId,
  id: AssetName,
) -> Output {
  expect [output] = list.filter(
    tx.outputs,
    fn(output) { assets.quantity_of(output.value, own, id) > 0 },
  )
  expect output.address == box.address && output.reference_script == None
  output
}

fn unchanged_box(
  tx: Transaction,
  box: Output,
  own: PolicyId,
  datum: StreamDatum,
) -> Bool {
  let output = continuing(tx, box, own, own_id(box, own))
  output.value == box.value && output.datum == InlineDatum(datum)
}

fn top_up(
  tx: Transaction,
  box: Output,
  own: PolicyId,
  datum: StreamDatum,
) -> Bool {
  let (lower, upper) = bounds(tx)
  let id = own_id(box, own)
  let output = continuing(tx, box, own, id)
  expect InlineDatum(data) = output.datum
  expect new: StreamDatum = data
  let not_lower = fn(t) {
    earned(new, t) >= earned(datum, t) && withdrawable(new, t) >= withdrawable(
      datum,
      t,
    )
  }
  and {
    authorized(tx, datum.payer),
    new == StreamDatum {
      ..datum,
      asset: VestedAsset { ..datum.asset, total: new.asset.total },
      end: new.end,
    },
    new.asset.total >= datum.asset.total,
    new.end >= datum.end,
    not_lower(lower),
    not_lower(upper),
    holds(output.value, own, id, new),
  }
}

fn cancel(
  tx: Transaction,
  box: Output,
  own: PolicyId,
  datum: StreamDatum,
) -> Bool {
  let (_, upper) = bounds(tx)
  let id = own_id(box, own)
  let VestedAsset { policy, name, total } = datum.asset
  let owed = earned(datum, upper) - datum.paid
  let owed_lovelace = if is_ada(datum.asset) {
    owed
  } else {
    0
  }
  let tagged = list.filter(
    tx.outputs,
    fn(output) { output.datum == InlineDatum(id) },
  )
  let refunded = fn(refund: Output, payee_lovelace: Int) {
    and {
      refund.address == datum.refund_to,
      assets.quantity_of(refund.value, policy, name) >= total - datum.paid - owed,
      assets.lovelace_of(refund.value) + payee_lovelace >= assets.lovelace_of(
        box.value,
      ),
    }
  }
  and {
    payer_or_guardian(tx, datum) || authorized(
      tx,
      datum.payee.payment_credential,
    ),
    assets.quantity_of(tx.mint, own, id) == -1,
    if owed > 0 {
      expect [payee, refund] = tagged
      let payee_lovelace = assets.lovelace_of(payee.value)
      and {
        payee.address == datum.payee,
        assets.quantity_of(payee.value, policy, name) >= owed,
        payee_lovelace - owed_lovelace <= max_output_lovelace,
        refunded(refund, payee_lovelace),
      }
    } else {
      expect [refund] = tagged
      refunded(refund, 0)
    },
  }
}
