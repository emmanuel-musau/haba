use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{OutputReference, Transaction}

/// Payment streams: one script hash for stream addresses, the stream ID policy
/// and the stake credential that validates batched payouts.
validator stream(settings_policy: PolicyId, settings_token_name: AssetName) {
  mint(_redeemer: Data, _policy_id: PolicyId, _tx: Transaction) {
    fail @"mint: not implemented"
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
