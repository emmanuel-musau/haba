use aiken/collection/dict.{Dict}
use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/settings/utils.{get_settings_datum}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use haba/constants.{max_fee_bps}
use haba/context.{authorized}
use haba/earned.{datum_well_formed, payment_stream_id}
use haba/escrow.{holds}
use haba/types.{Clocked, Continuous, FeeConfig, PaymentStreamDatum}

/// A create: one funded, well-formed escrow per minted payment stream ID, one asset, and the protocol fee.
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
    fn(i) {
      new_payment_stream(tx, own_policy, minted, payment_stream_id(seed, i))
    },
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

fn new_payment_stream(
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
  expect datum: PaymentStreamDatum = data
  expect and {
      address.payment_credential == Script(own_policy),
      datum_well_formed(datum),
      authorized(tx, datum.payer),
      when datum.kind is {
        Continuous -> datum.paused_at == None
        Clocked { clocked_in_at, .. } ->
          datum.paused_at == Some(datum.start) && clocked_in_at == None
      },
      datum.paused_for == 0,
      datum.paid_periods == 0,
      datum.paid == 0,
      holds(value, own_policy, id, datum),
    }
  datum.asset
}
