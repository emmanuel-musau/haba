use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{OutputReference, Transaction}
use rillpay/mint
use rillpay/types.{Close, Create, MintRedeemer}

/// Payment streams: one script hash for stream addresses, the stream ID policy
/// and the stake credential that validates batched payouts.
validator stream(settings_policy: PolicyId, settings_token_name: AssetName) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      Create { seed } ->
        mint.create(tx, policy_id, seed, settings_policy, settings_token_name)
      Close -> mint.close(tx, policy_id)
    }
  }

  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    _own_ref: OutputReference,
    _tx: Transaction,
  ) {
    fail @"spend: not implemented"
  }

  withdraw(_redeemer: Data, _account: Credential, _tx: Transaction) {
    fail @"withdraw: not implemented"
  }

  publish(_redeemer: Data, _certificate: Certificate, _tx: Transaction) {
    fail @"publish: not implemented"
  }

  else(_) {
    fail
  }
}
