use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, Output, Spend, Transaction}
use rillpay/constants.{agent_fee_lovelace, max_output_lovelace}
use rillpay/context.{bounds}
use rillpay/earned.{payout_due, payout_period, vested}
use rillpay/escrow.{continuing, holds, id_of, is_ada, tagged}
use rillpay/types.{PaymentStreamDatum, Payout}

/// A batched payout: every payment stream escrow spent with `Payout` pays its vested pay,
/// and each escrow loses no more lovelace than its own outputs receive plus its agent fee.
pub fn validate(tx: Transaction, own: PolicyId) -> Bool {
  let (lower, _) = bounds(tx)
  let payout: Data = Payout
  let escrows = list.filter(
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
  expect [_, ..] = escrows
  list.all(escrows, fn(input) { pay(tx, own, input.output, lower) })
}

fn pay(tx: Transaction, own: PolicyId, escrow: Output, lower: Int) -> Bool {
  expect InlineDatum(data) = escrow.datum
  expect datum: PaymentStreamDatum = data
  let id = id_of(escrow, own)
  let amount = vested(datum, lower) - datum.paid
  let paid = datum.paid + amount
  let tagged = tagged(tx, id)
  let escrow_lovelace = assets.lovelace_of(escrow.value)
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
      escrow_lovelace <= assets.lovelace_of(payee.value) + assets.lovelace_of(
        refund.value,
      ) + agent_fee_lovelace,
    }
  } else {
    expect [payee] = tagged
    let output = continuing(tx, escrow, own, id)
    let next = PaymentStreamDatum {
      ..datum,
      paid_periods: payout_period(datum, lower),
      paid,
    }
    and {
      pays(payee, datum, amount),
      output.datum == InlineDatum(next),
      holds(output.value, own, id, next),
      escrow_lovelace - assets.lovelace_of(output.value) <= assets.lovelace_of(
        payee.value,
      ) + agent_fee_lovelace,
    }
  }
}

fn pays(payee: Output, datum: PaymentStreamDatum, amount: Int) -> Bool {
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
