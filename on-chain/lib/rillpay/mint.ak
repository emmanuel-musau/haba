use aiken/collection/dict.{Dict}
use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/authorization.{is_authorized}
use contracts_library/settings/utils.{get_settings_datum}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use rillpay/constants.{max_fee_bps}
use rillpay/earned.{datum_well_formed, reserve_required, stream_id}
use rillpay/types.{FeeConfig, StreamDatum}

/// A create: one funded, well-formed box per minted stream ID, one asset, and the protocol fee.
pub fn create(
  tx: Transaction,
  own_policy: PolicyId,
  seed: OutputReference,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Bool {
  let minted = assets.tokens(tx.mint, own_policy)
  expect [first, ..rest] = list.map(
    list.range(0, dict.size(minted) - 1),
    fn(i) { new_stream(tx, own_policy, minted, stream_id(seed, i)) },
  )
  let VestedAsset { policy, name, .. } = first
  expect
    list.all(rest, fn(asset) { asset.policy == policy && asset.name == name })
  let total = list.foldl(
    rest,
    first.total,
    fn(asset, sum) { sum + asset.total },
  )
  expect config: FeeConfig = get_settings_datum(
    tx,
    settings_policy,
    settings_token_name,
  ).current
  let fee = total * config.fee_bps / 10_000
  and {
    list.any(tx.inputs, fn(input) { input.output_reference == seed }),
    0 <= config.fee_bps,
    config.fee_bps <= max_fee_bps,
    fee == 0 || list.any(
      tx.outputs,
      fn(output) {
        output.address == config.treasury && assets.quantity_of(
          output.value,
          policy,
          name,
        ) >= fee
      },
    ),
  }
}

/// A close: every token minted under the policy is burned one at a time.
pub fn close(tx: Transaction, own_policy: PolicyId) -> Bool {
  list.all(
    dict.values(assets.tokens(tx.mint, own_policy)),
    fn(quantity) { quantity == -1 },
  )
}

fn new_stream(
  tx: Transaction,
  own_policy: PolicyId,
  minted: Dict<AssetName, Int>,
  id: AssetName,
) -> VestedAsset {
  expect dict.get(minted, id) == Some(1)
  expect  
      [
        Output {
          address,
          value,
          datum: InlineDatum(data),
          reference_script: None,
        },
      ]
    = list.filter(
    tx.outputs,
    fn(output) { assets.quantity_of(output.value, own_policy, id) > 0 },
  )
  expect datum: StreamDatum = data
  let VestedAsset { policy, name, total } = datum.asset
  let token = assets.from_asset(own_policy, id, 1)
  let streamed_lovelace = if policy == assets.ada_policy_id && name == assets.ada_asset_name {
    total
  } else {
    0
  }
  expect and {
      address.payment_credential == Script(own_policy),
      datum_well_formed(datum),
      is_authorized(datum.payer, tx.extra_signatories, tx.withdrawals),
      datum.paused_at == None,
      datum.paused_for == 0,
      datum.paid_periods == 0,
      assets.without_lovelace(value) == assets.merge(
        token,
        assets.from_asset(policy, name, total - streamed_lovelace),
      ),
      assets.lovelace_of(value) >= reserve_required(datum) + streamed_lovelace,
    }
  datum.asset
}
