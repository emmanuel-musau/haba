use cardano/assets.{AssetName, PolicyId, quantity_of}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{Transaction}

/// Registration of the payment stream stake credential, or its deregistration when the
/// transaction burns the settings NFT (D13); the ledger runs this script only
/// for certificates whose credential is its own hash.
pub fn allows(
  certificate: Certificate,
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Bool {
  when certificate is {
    RegisterCredential { .. } -> True
    UnregisterCredential { .. } ->
      quantity_of(tx.mint, settings_policy, settings_token_name) == -1
    _ -> False
  }
}
