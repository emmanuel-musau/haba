use cardano/certificate.{Certificate, RegisterCredential}

/// Only registration of the stream stake credential (D13); the ledger runs this
/// script only for certificates whose credential is its own hash.
pub fn allows(certificate: Certificate) -> Bool {
  when certificate is {
    RegisterCredential { .. } -> True
    _ -> False
  }
}
