use aiken/collection/list
use cardano/address.{Script}
use cardano/assets
use cardano/certificate.{
  AlwaysAbstain, AuthorizeConstitutionalCommitteeProxy, DelegateBlockProduction,
  DelegateCredential, DelegateVote, RegisterAndDelegateCredential,
  RegisterCredential, RegisterDelegateRepresentative,
  RetireFromConstitutionalCommittee, UnregisterCredential,
  UnregisterDelegateRepresentative, UpdateDelegateRepresentative,
}
use cardano/transaction.{Transaction, placeholder}
use rillpay/fixtures.{own, settings_name, settings_policy, tusd}
use rillpay/publish

const pool = #"55555555555555555555555555555555555555555555555555555555"

fn burning(policy: ByteArray) -> Transaction {
  Transaction {
    ..placeholder,
    mint: assets.from_asset(policy, settings_name, -1),
  }
}

fn allows(certificate, tx) {
  publish.allows(certificate, tx, settings_policy, settings_name)
}

test register_own_credential() {
  allows(
    RegisterCredential { credential: Script(own), deposit: Never },
    placeholder,
  )
}

test unregister_when_the_settings_nft_is_burned() {
  allows(
    UnregisterCredential { credential: Script(own), refund: Never },
    burning(settings_policy),
  )
}

test attack_unregister_without_burning_the_settings_nft() {
  let unregister = UnregisterCredential {
    credential: Script(own),
    refund: Never,
  }
  !allows(unregister, placeholder) && !allows(unregister, burning(tusd))
}

test reject_every_other_certificate() {
  let credential = Script(own)
  list.all(
    [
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
    fn(certificate) { !allows(certificate, burning(settings_policy)) },
  )
}
