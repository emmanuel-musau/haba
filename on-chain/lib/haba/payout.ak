use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, Output, Spend, Transaction}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use haba/constants.{agent_fee_lovelace, max_output_lovelace}
use haba/context.{bounds}
use haba/earned.{payout_due, payout_period, vested, window_closed}
use haba/escrow.{continuing, holds, id_of, is_ada, tagged}
use haba/types.{PaymentStreamDatum, Payout}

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
  let VestedAsset { policy, name, total } = datum.asset
  expect payout_due(datum, lower)
  if paid == total || window_closed(datum, lower) {
    let refunded = fn(refund: Output, payee_lovelace: Int) {
      and {
        refund.address == datum.refund_to,
        is_ada(datum.asset) || assets.quantity_of(refund.value, policy, name) >= total - paid,
        escrow_lovelace <= payee_lovelace + assets.lovelace_of(refund.value) + agent_fee_lovelace,
      }
    }
    and {
      assets.quantity_of(tx.mint, own, id) == -1,
      if amount > 0 {
        expect [payee, refund] = tagged
        pays(payee, datum, amount) && refunded(
          refund,
          assets.lovelace_of(payee.value),
        )
      } else {
        expect [refund] = tagged
        refunded(refund, 0)
      },
    }
  } else {
    expect amount > 0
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
