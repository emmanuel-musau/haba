use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{OutputReference, Transaction}
use rillpay/mint
use rillpay/payout
use rillpay/publish
use rillpay/spend
use rillpay/types.{
  Close, Create, MintRedeemer, PaymentStreamDatum, SpendRedeemer,
}

/// Payment streams: one script hash for payment stream addresses, the payment stream ID policy
/// and the stake credential that validates batched payouts.
validator payment_stream(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      Create { seed } ->
        mint.create(tx, policy_id, seed, settings_policy, settings_token_name)
      Close -> mint.close(tx, policy_id)
    }
  }

  spend(
    datum: Option<PaymentStreamDatum>,
    redeemer: SpendRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum
    spend.validate(tx, own_ref, datum, redeemer)
  }

  withdraw(_redeemer: Data, account: Credential, tx: Transaction) {
    expect Script(own) = account
    payout.validate(tx, own)
  }

  publish(_redeemer: Data, certificate: Certificate, tx: Transaction) {
    publish.allows(certificate, tx, settings_policy, settings_token_name)
  }

  else(_) {
    fail
  }
}
