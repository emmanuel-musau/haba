use cardano/address.{Address, Script, VerificationKey, from_verification_key}
use cardano/assets.{AssetName}
use cardano/transaction.{InlineDatum, Output}
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use haba/earned.{reserve_required}
use haba/types.{Clocked, Continuous, PaymentStreamDatum}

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
    kind: Continuous,
  }
}

pub const hour = 3_600_000

/// `total` units of `tusd` for 40 hours of work clocked in over 4 weeks from time 0, clocked out.
pub fn clocked_payment_stream(total: Int) -> PaymentStreamDatum {
  PaymentStreamDatum {
    ..payment_stream(total),
    end: 28 * 24 * hour,
    pay_period: 1000,
    paused_at: Some(0),
    kind: Clocked { work_ms: 40 * hour, clocked_in_at: None },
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
