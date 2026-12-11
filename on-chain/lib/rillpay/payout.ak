use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, Output, Spend, Transaction}
use rillpay/box.{continuing, holds, id_of, is_ada, tagged}
use rillpay/constants.{max_output_lovelace, tip_lovelace}
use rillpay/context.{bounds}
use rillpay/earned.{payout_due, payout_period, withdrawable}
use rillpay/types.{Payout, StreamDatum}

/// A batched payout: every stream box spent with `Payout` pays its unlocked pay,
/// and each box loses no more lovelace than its own outputs receive plus its tip.
pub fn validate(tx: Transaction, own: PolicyId) -> Bool {
  let (lower, _) = bounds(tx)
  let payout: Data = Payout
  let boxes = list.filter(
    tx.inputs,
    fn(input) {
      and {
        input.output.address.payment_credential == Script(own),
        pairs.get_first(tx.redeemers, Spend(input.output_reference)) == Some(
          payout,
        ),
      }
    },
  )
  expect [_, ..] = boxes
  list.all(boxes, fn(input) { pay(tx, own, input.output, lower) })
}

fn pay(tx: Transaction, own: PolicyId, box: Output, lower: Int) -> Bool {
  expect InlineDatum(data) = box.datum
  expect datum: StreamDatum = data
  let id = id_of(box, own)
  let amount = withdrawable(datum, lower) - datum.paid
  let paid = datum.paid + amount
  let tagged = tagged(tx, id)
  let box_lovelace = assets.lovelace_of(box.value)
  expect and {
      payout_due(datum, lower),
      amount > 0,
    }
  if paid == datum.asset.total {
    expect [payee, refund] = tagged
    and {
      pays(payee, datum, amount),
      refund.address == datum.refund_to,
      assets.quantity_of(tx.mint, own, id) == -1,
      box_lovelace <= assets.lovelace_of(payee.value) + assets.lovelace_of(
        refund.value,
      ) + tip_lovelace,
    }
  } else {
    expect [payee] = tagged
    let output = continuing(tx, box, own, id)
    let next = StreamDatum {
      ..datum,
      paid_periods: payout_period(datum, lower),
      paid,
    }
    and {
      pays(payee, datum, amount),
      output.datum == InlineDatum(next),
      holds(output.value, own, id, next),
      box_lovelace - assets.lovelace_of(output.value) <= assets.lovelace_of(
        payee.value,
      ) + tip_lovelace,
    }
  }
}

fn pays(payee: Output, datum: StreamDatum, amount: Int) -> Bool {
  let lovelace = assets.lovelace_of(payee.value)
  and {
    payee.address == datum.payee,
    if is_ada(datum.asset) {
      lovelace >= amount && lovelace - amount <= max_output_lovelace
    } else {
      and {
        assets.quantity_of(payee.value, datum.asset.policy, datum.asset.name) == amount,
        lovelace <= max_output_lovelace,
      }
    },
  }
}
