use aiken/collection/list
use cardano/address.{Script}
use cardano/certificate.{
  AlwaysAbstain, AuthorizeConstitutionalCommitteeProxy, DelegateBlockProduction,
  DelegateCredential, DelegateVote, RegisterAndDelegateCredential,
  RegisterCredential, RegisterDelegateRepresentative,
  RetireFromConstitutionalCommittee, UnregisterCredential,
  UnregisterDelegateRepresentative, UpdateDelegateRepresentative,
}
use rillpay/fixtures.{own}
use rillpay/publish.{allows}

const pool = #"55555555555555555555555555555555555555555555555555555555"

test register_own_credential() {
  allows(RegisterCredential { credential: Script(own), deposit: Never })
}

test reject_every_other_certificate() {
  let credential = Script(own)
  list.all(
    [
      UnregisterCredential { credential, refund: Never },
      DelegateCredential {
        credential,
        delegate: DelegateBlockProduction { stake_pool: pool },
      },
      DelegateCredential {
        credential,
        delegate: DelegateVote { delegate_representative: AlwaysAbstain },
      },
      RegisterAndDelegateCredential {
        credential,
        delegate: DelegateBlockProduction { stake_pool: pool },
        deposit: 2_000_000,
      },
      RegisterDelegateRepresentative {
        delegate_representative: credential,
        deposit: 500_000_000,
      },
      UpdateDelegateRepresentative { delegate_representative: credential },
      UnregisterDelegateRepresentative {
        delegate_representative: credential,
        refund: 500_000_000,
      },
      AuthorizeConstitutionalCommitteeProxy {
        constitutional_committee_member: credential,
        proxy: credential,
      },
      RetireFromConstitutionalCommittee {
        constitutional_committee_member: credential,
      },
    ],
    fn(certificate) { !allows(certificate) },
  )
}
