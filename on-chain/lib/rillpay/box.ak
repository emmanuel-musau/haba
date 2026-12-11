use cardano/assets.{AssetName, Assets, PolicyId}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use rillpay/earned.{reserve_required}
use rillpay/types.{StreamDatum}

pub fn is_ada(asset: VestedAsset) -> Bool {
  asset.policy == assets.ada_policy_id && asset.name == assets.ada_asset_name
}

/// The box value holds the stream ID, `total - paid` of the asset and at least
/// `reserve_required` lovelace beyond any unpaid ADA, and nothing else.
pub fn holds(
  value: Assets,
  own_policy: PolicyId,
  id: AssetName,
  datum: StreamDatum,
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
