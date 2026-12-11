use aiken/collection/pairs
use aiken/math
use cardano/address.{Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use haba/constants.{max_output_lovelace, max_session_ms}
use haba/context.{authorized, bounds}
use haba/earned.{earned, session_end, vested}
use haba/escrow.{continuing, holds, id_of, is_ada, tagged}
use haba/types.{
  Cancel, ClockIn, ClockOut, Clocked, Continuous, Pause, PaymentStreamDatum,
  Payout, Resume, SpendRedeemer, TopUp,
}

/// A payment stream escrow spent with `redeemer`.
pub fn validate(
  tx: Transaction,
  own_ref: OutputReference,
  datum: PaymentStreamDatum,
  redeemer: SpendRedeemer,
) -> Bool {
  expect Some(Input { output: escrow, .. }) = find_input(tx.inputs, own_ref)
  expect Script(own) = escrow.address.payment_credential
  when redeemer is {
    Payout -> pairs.has_key(tx.withdrawals, Script(own))
    Pause -> {
      let (_, upper) = bounds(tx)
      and {
        payer_or_guardian(tx, datum),
        when datum.kind is {
          Continuous -> and {
              datum.paused_at == None,
              unchanged_escrow(
                tx,
                escrow,
                own,
                PaymentStreamDatum { ..datum, paused_at: Some(upper) },
              ),
            }
          Clocked { .. } -> clock_out(tx, escrow, own, datum, upper)
        },
      }
    }
    ClockOut -> {
      let (lower, _) = bounds(tx)
      and {
        authorized(tx, datum.payee.payment_credential),
        clock_out(tx, escrow, own, datum, lower),
      }
    }
    ClockIn -> clock_in(tx, escrow, own, datum)
    Resume -> {
      let (lower, _) = bounds(tx)
      expect Some(paused_at) = datum.paused_at
      and {
        datum.kind == Continuous,
        payer_or_guardian(tx, datum),
        lower >= paused_at,
        unchanged_escrow(
          tx,
          escrow,
          own,
          PaymentStreamDatum {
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
    TopUp -> top_up(tx, escrow, own, datum)
    Cancel -> cancel(tx, escrow, own, datum)
  }
}

fn payer_or_guardian(tx: Transaction, datum: PaymentStreamDatum) -> Bool {
  authorized(tx, datum.payer) || when datum.guardian is {
    Some(guardian) -> authorized(tx, guardian)
    None -> False
  }
}

fn unchanged_escrow(
  tx: Transaction,
  escrow: Output,
  own: PolicyId,
  datum: PaymentStreamDatum,
) -> Bool {
  let output = continuing(tx, escrow, own, id_of(escrow, own))
  output.value == escrow.value && output.datum == InlineDatum(datum)
}

/// Ends a clocked payment stream's open session at `t`, or where it stopped counting.
fn clock_out(
  tx: Transaction,
  escrow: Output,
  own: PolicyId,
  datum: PaymentStreamDatum,
  t: Int,
) -> Bool {
  expect Clocked { work_ms, clocked_in_at: Some(clocked_in_at) } = datum.kind
  let new = PaymentStreamDatum {
    ..datum,
    paused_at: Some(session_end(datum, clocked_in_at, t)),
    kind: Clocked { work_ms, clocked_in_at: None },
  }
  and {
    datum.paused_at == None,
    t >= clocked_in_at,
    earned(new, t) >= datum.paid,
    unchanged_escrow(tx, escrow, own, new),
  }
}

/// Opens a session at the upper bound, after closing one past `max_session_ms`.
fn clock_in(
  tx: Transaction,
  escrow: Output,
  own: PolicyId,
  datum: PaymentStreamDatum,
) -> Bool {
  let (lower, upper) = bounds(tx)
  expect Clocked { work_ms, clocked_in_at } = datum.kind
  let stopped = when (datum.paused_at, clocked_in_at) is {
    (Some(paused_at), None) -> paused_at
    (None, Some(clocked_in_at)) -> {
      expect lower >= clocked_in_at + max_session_ms
      session_end(datum, clocked_in_at, lower)
    }
    _ -> fail
  }
  and {
    authorized(tx, datum.payee.payment_credential),
    datum.start <= lower,
    upper < datum.end,
    upper >= stopped,
    unchanged_escrow(
      tx,
      escrow,
      own,
      PaymentStreamDatum {
        ..datum,
        paused_at: None,
        paused_for: datum.paused_for + upper - stopped,
        kind: Clocked { work_ms, clocked_in_at: Some(upper) },
      },
    ),
  }
}

fn top_up(
  tx: Transaction,
  escrow: Output,
  own: PolicyId,
  datum: PaymentStreamDatum,
) -> Bool {
  let (lower, upper) = bounds(tx)
  let id = id_of(escrow, own)
  let output = continuing(tx, escrow, own, id)
  expect InlineDatum(data) = output.datum
  expect new: PaymentStreamDatum = data
  let not_lower = fn(t) {
    earned(new, t) >= earned(datum, t) && vested(new, t) >= vested(datum, t)
  }
  and {
    datum.kind == Continuous,
    authorized(tx, datum.payer),
    new == PaymentStreamDatum {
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
  escrow: Output,
  own: PolicyId,
  datum: PaymentStreamDatum,
) -> Bool {
  let (_, upper) = bounds(tx)
  let id = id_of(escrow, own)
  let VestedAsset { policy, name, total } = datum.asset
  let owed = earned(datum, upper) - datum.paid
  let owed_lovelace = if is_ada(datum.asset) {
    owed
  } else {
    0
  }
  let tagged = tagged(tx, id)
  let refunded = fn(refund: Output, payee_lovelace: Int) {
    and {
      refund.address == datum.refund_to,
      assets.quantity_of(refund.value, policy, name) >= total - datum.paid - owed,
      assets.lovelace_of(refund.value) + payee_lovelace >= assets.lovelace_of(
        escrow.value,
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
