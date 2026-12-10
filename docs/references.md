# References

Facts the design and pitch rely on, with where each was checked. Dates are when they were checked.

## ContractsLibrary
`input-output-hk/contracts-library-aiken` v0.2.0 and `@contracts-library/meshjs` 0.2.0. Pre-release and unaudited.

| Piece | File | Used for |
|---|---|---|
| `is_authorized` | `lib/contracts_library/authorization.ak` | Payer, guardian and payee checks; key or script credential via withdraw zero |
| `vested_quantity` | `lib/contracts_library/vesting/linear.ak` | Earned and withdrawable; floors, never over-releases |
| `VestedAsset`, `bundle_well_formed` | `lib/contracts_library/vesting/types.ak`, `linear.ak` | The streamed asset and its total |
| `fee_within_cap` | `lib/contracts_library/smart_wallet/withdrawal_scripts/fee_cap_logic.ak` | Caps the fee paid from a stream's reserve |
| `get_settings_datum` | `lib/contracts_library/settings/utils.ak` | Reads the fee config from a reference input; settings policy and token name must be validator parameters |
| `SettingsDatum` | `lib/contracts_library/settings/types.ak` | `current: Data`, `next`, `next_apply` for delayed changes |
| Settings builders | `@contracts-library/meshjs` `settings` (`settingsScript`, `launchParts`, `proposeParts`, `applyParts`) | Deploying and changing settings |

The library's vesting `Cancel` only recovers funds after `recovery_time`; it cannot stop a schedule early, so pause and the cancel split are new.

## Cardano patterns borrowed
| Rillpay | Cardano | Source |
|---|---|---|
| Pay unlocks each period (D5, D6) | Rewards paid at each epoch boundary | `cardano-ledger` docs, `reward-calculation/HowRewardCalculationWorks.md` |
| Automatic payout (D23) | Rewards credited without a claim; withdrawn at will | same |
| Unlocked pay is final (D21) | Rewards computed from fixed snapshots (mark, set, go) | same |
| Payouts spread over an hour (D26) | Reward calculation pulsed across the epoch | same |
| Submitter tip (D22) | Block producers earn fees for including transactions | same |
| Delayed fee changes (D24) | Parameter changes enacted at the next epoch boundary | `cardano-ledger` ADR 8, `adr/2024-04-30_008-pparams-update.md` |

Ledger rules checked in `IntersectMBO/cardano-ledger`, `eras/conway/impl/src/Cardano/Ledger/Conway/Rules/Ledger.hs`: a reward withdrawal must equal the full balance (`ConwayIncompleteWithdrawals`, `Mismatch RelEQ`), and reward balances are ADA only. A transaction cannot pay into a reward account, so streams cannot pay through staking.

## Chain access
- Blockfrost is winding down, announced 1 Dec 2026: preview closes 15 Dec 2026, preprod 30 Dec 2026, mainnet 31 Jan 2027.
- Mesh `@meshsdk/core` 2.0.1 ships `KoiosProvider` (`new KoiosProvider(baseUrl)` or `new KoiosProvider(network, token)`).
- Koios endpoints used: `credential_utxos`, `address_utxos`, `asset_utxos`, `asset_txs`, `tx_info`, `tx_metadata`, `submittx`, `ogmios`.

## Market (checked 2026-12-10)
- DefiLlama: Cardano DeFi TVL about $39M (rank 35); stablecoins on Cardano about $55.6M.
- Catalyst Explorer, title search "payroll": 0 of 4 proposals funded.
- ContractsLibrary candidate tracker (input-output-hk/contracts-library#16) lists streaming (#39) as unbuilt.
- Of 52 public repos scaffolded with cardano-init on 10 Dec, about 10 build vesting or time-based pay, and at least one has a dispute pause.
