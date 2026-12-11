use cardano/address.{Address, Script, VerificationKey, from_verification_key}
use cardano/assets.{AssetName}
use cardano/transaction.{InlineDatum, Output}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use rillpay/earned.{reserve_required}
use rillpay/types.{PaymentStreamDatum}

pub const own = #"11111111111111111111111111111111111111111111111111111111"

pub const settings_policy =
  #"22222222222222222222222222222222222222222222222222222222"

pub const settings_name = "settings"

pub const payer_key =
  #"33333333333333333333333333333333333333333333333333333333"

pub const payee_key =
  #"77777777777777777777777777777777777777777777777777777777"

pub const tusd = #"44444444444444444444444444444444444444444444444444444444"

pub const month = 2_592_000_000

/// 12,000 tUSD-style units of `tusd`, paid monthly over 12 months from time 0.
pub fn payment_stream(total: Int) -> PaymentStreamDatum {
  PaymentStreamDatum {
    payer: VerificationKey(payer_key),
    refund_to: from_verification_key(payer_key),
    payee: from_verification_key(payee_key),
    guardian: None,
    asset: VestedAsset { policy: tusd, name: "tUSD", total },
    start: 0,
    end: 12 * month,
    pay_period: month,
    paused_at: None,
    paused_for: 0,
    paid_periods: 0,
    paid: 0,
  }
}

pub fn ada_payment_stream(total: Int) -> PaymentStreamDatum {
  PaymentStreamDatum {
    ..payment_stream(total),
    asset: VestedAsset { policy: "", name: "", total },
  }
}

pub fn payment_stream_address() -> Address {
  Address { payment_credential: Script(own), stake_credential: None }
}

/// An escrow for `d` holding exactly its unpaid asset, its required reserve and the ID token.
pub fn escrow(id: AssetName, d: PaymentStreamDatum) -> Output {
  let VestedAsset { policy, name, total } = d.asset
  Output {
    address: payment_stream_address(),
    value: assets.from_lovelace(reserve_required(d))
      |> assets.add(policy, name, total - d.paid)
      |> assets.add(own, id, 1),
    datum: InlineDatum(d),
    reference_script: None,
  }
}
