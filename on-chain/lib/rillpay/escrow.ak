use aiken/collection/dict
use aiken/collection/list
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{InlineDatum, Output, Transaction}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use rillpay/earned.{reserve_required}
use rillpay/types.{PaymentStreamDatum}

pub fn is_ada(asset: VestedAsset) -> Bool {
  asset.policy == assets.ada_policy_id && asset.name == assets.ada_asset_name
}

/// The escrow value holds the payment stream ID, `total - paid` of the asset and at least
/// `reserve_required` lovelace beyond any unpaid ADA, and nothing else.
pub fn holds(
  value: Assets,
  own_policy: PolicyId,
  id: AssetName,
  datum: PaymentStreamDatum,
) -> Bool {
  let VestedAsset { policy, name, total } = datum.asset
  let unpaid = total - datum.paid
  let unpaid_lovelace = if is_ada(datum.asset) {
    unpaid
  } else {
    0
  }
  and {
    assets.without_lovelace(value) == assets.merge(
      assets.from_asset(own_policy, id, 1),
      assets.from_asset(policy, name, unpaid - unpaid_lovelace),
    ),
    assets.lovelace_of(value) >= reserve_required(datum) + unpaid_lovelace,
  }
}

/// The ID of the payment stream whose escrow is `escrow`; the escrow holds exactly one token under `own`.
pub fn id_of(escrow: Output, own: PolicyId) -> AssetName {
  expect [Pair(id, 1)] = dict.to_pairs(assets.tokens(escrow.value, own))
  id
}

/// The one output holding the payment stream ID, at the escrow's own address and with no reference script.
pub fn continuing(
  tx: Transaction,
  escrow: Output,
  own: PolicyId,
  id: AssetName,
) -> Output {
  expect [output] = list.filter(
    tx.outputs,
    fn(output) { assets.quantity_of(output.value, own, id) > 0 },
  )
  expect output.address == escrow.address && output.reference_script == None
  output
}

/// Outputs tagged for the payment stream: their inline datum is its ID.
pub fn tagged(tx: Transaction, id: AssetName) -> List<Output> {
  list.filter(tx.outputs, fn(output) { output.datum == InlineDatum(id) })
}
