# Design

## Product
Rillpay streams stablecoin pay on Cardano. Pay builds up every second and unlocks each pay period. Payouts run automatically and anyone can submit them, and the payer can pause or end a stream but never take back pay that is already earned.

## How it works
### Pieces
| Piece | Role |
|---|---|
| Stream box | A UTxO at the stream script holding the streamed asset, an ADA reserve and one stream ID token |
| Stream script | `validators/stream.ak`: the rules for every box |
| Stream ID token | Proves a box is a genuine stream; burned when the stream ends |
| Payer | Funds the stream; can pause, resume, top up and cancel |
| Guardian | Optional; can pause, resume and cancel |
| Payee | Any Cardano address; can cancel |
| Payout keeper | Stateless script that pays unlocked pay; anyone can run it and earn the tip |
| Settings | ContractsLibrary settings UTxO holding the fee rate and treasury |

Any role that authorises (payer, guardian, payee) is a `Credential`: a key, a native multisig, a ContractsLibrary smart wallet or a DAO.

### Transactions
| Transaction | Signed by | Effect |
|---|---|---|
| Create | Payer | Locks funds and reserve in one box per stream, mints each stream ID, pays the protocol fee |
| Payout | Anyone | Pays each stream's unlocked pay to its payee, optionally a tip to the submitter; the last payout burns the ID and returns the reserve |
| Pause | Payer or guardian | Stops earning from the pause time |
| Resume | Payer or guardian | Restarts earning; the end moves later by the paused time after the stream started |
| Top up | Payer | Adds funds and extends the end |
| Cancel | Payer, guardian or payee | Pays everything earned to the second to the payee, returns the rest and the reserve to the payer, burns the ID |
| Deploy | Operator, once per network | Launches settings, publishes the reference script, registers the stream stake credential |

### Earned and withdrawable
The chain stores terms, not a balance. Every number is computed from the datum and a time.

Example: 12,000 over 12 monthly periods, day 45, one payout so far:

| | Amount |
|---|---|
| Earned (rises every second) | about 1,479 |
| Withdrawable (unlocked at the end of month 1) | 1,000 |
| Paid | 1,000 |
| Payable now | 0; the next 1,000 unlocks at the end of month 2 |
| Paid on cancel today | about 479 more |

The contract reads time from the transaction's validity range (D7). The app runs the same formula with the device clock for display.

### Scripts
| Script | Source | Purpose |
|---|---|---|
| `stream` | Ours | `mint` (create, close), `spend` (pause, resume, top up, cancel, payout hand-off), `withdraw` (batched payout), `publish` (stake registration) |
| Settings | ContractsLibrary, unchanged | Fee rate and treasury, read as a reference input |
| tUSD | Native script | Test stablecoin, devnet and preprod only |

## Decisions
Issues cite these by number.

### On-chain
- **D1 One stream, one UTxO.** A stream is a UTxO at the stream script holding the streamed asset, an ADA reserve and one stream ID token. Nothing else is held.
- **D2 One validator, four handlers.** `validators/stream.ak` has `mint`, `spend`, `withdraw` and `publish` handlers sharing one script hash: the payment credential of every stream address, the ID token policy and the stake credential that validates batched payouts. Parameters: the ContractsLibrary settings policy ID and token name (the library requires these as parameters, `settings/utils.ak`).
- **D3 Stream ID.** Minted under the stream policy on create. Name = `blake2b_256(serialise((seed, i)))`, where `seed` is an output reference the create transaction spends (named in the redeemer) and `i` is the stream's position among the transaction's new streams.
- **D4 Datum** `StreamDatum`, inline only:
  - `payer: Credential` (authorises pause, resume, top up, cancel)
  - `refund_to: Address` (receives unearned funds and the reserve)
  - `payee: Address`
  - `guardian: Option<Credential>`
  - `asset: VestedAsset` (ContractsLibrary type: policy, name, total; ADA is the empty policy)
  - `start: Int`, `end: Int`, `step: Int` (POSIX ms)
  - `paused_at: Option<Int>`, `paused_for: Int` (ms)
  - `paid_periods: Int` (payout periods already paid)
  - `paid: Int` (amount of the asset paid out so far)
  
  Only `asset.total`, `end`, `paused_at`, `paused_for`, `paid_periods` and `paid` ever change. A box always holds `total − paid` of the asset, so for ADA streams the reserve is the lovelace beyond that.
- **D5 Earned and withdrawable.** `length = end - start`. `active(t) = min(t, paused_at ? t) - start - paused_for`, clamped to `[0, length]`.
  - `earned(t)`: `total` when `active >= length`, otherwise `vested_quantity(total, 0, length, active)` (ContractsLibrary `vesting/linear`, floors). It rises every second.
  - `withdrawable(t)`: the same with `active - active % step` in place of `active`, so it rises once per step.
  - Both stay constant while paused. Both equal `total` at the effective end, `end + paused_for`.
- **D6 Step is the unlock period.** `0 < step <= length`. Payouts take `withdrawable`; Cancel pays `earned`.
  - Presets: every second (`step = 1000`), weekly, and monthly (`length / 12` for 12 periods).
  - Equal steps drift from calendar dates by up to about two days, and the UI says so.
- **D7 Time.** The validity range is finite and at most 600,000 ms wide. Payout and Resume read the lower bound; Pause and Cancel read the upper bound. Each choice favours the payee.
- **D8 Roles** use `contracts_library/authorization.is_authorized`, so any role can be a key, a native multisig, a smart wallet or a DAO.
  - Pause, Resume: payer or guardian
  - TopUp: payer
  - Cancel: payer, guardian, or the payee's payment credential
- **D9 Payout.** Anyone may submit. The spend handler only checks that the stream script's withdrawal is in the transaction. The withdraw handler validates every stream input spent with `Payout`, found by its redeemer in the transaction, and needs at least one:
  - the payout is due: `payout_period(lower) > paid_periods`, or everything has unlocked. `payout_period` counts whole payout intervals of active time, where the interval is `max(step, 1 week)`
  - amount = withdrawable − `paid`, so one payout pays everything unlocked
  - the continuing datum sets `paid_periods = payout_period(lower)` and adds the amount to `paid`
  - one payee output per stream, with an inline datum equal to the stream ID (stops double satisfaction)
  - the continuing output has the same address, datum and token, and the rest of the asset
  - when nothing is left: no continuing output, the token is burned and the reserve goes to `refund_to` in an output whose inline datum is the stream ID
- **D10 ADA reserve.**
  - Each box holds at least `reserve_required` lovelace beyond any streamed ADA: `MIN_RESERVE` plus `(MAX_OUTPUT_LOVELACE + TIP_LOVELACE)` for each payout it can still make, `length / interval + 1 − paid_periods`. Every payout of the stream's life is funded at create, and what is left returns to `refund_to`.
  - In a payout, each box loses at most the lovelace in its own payee and refund outputs plus `TIP_LOVELACE`. The difference is the submitter's tip (D22); beyond it, boxes never pay the network fee, and one box's reserve never covers another's.
  - Each payee output holds at most `MAX_OUTPUT_LOVELACE` beyond the pay itself, so the cap limits the ADA carried with a token payout, and an ADA stream can still pay any amount.
  - Cancel follows the same rules: the payee output and the refund output both carry the stream ID as their inline datum, the payee output holds at most `MAX_OUTPUT_LOVELACE` beyond any ADA pay, and the two outputs together hold at least the box's lovelace.
  - The constants live in one module. Starting values: `MIN_RESERVE` 5 ADA, `MAX_OUTPUT_LOVELACE` 2 ADA; #18 measures and sets the final ones.
  - Example reserves: monthly over a year, 13 payouts, 32.3 ADA; per-second over 30 days, 5 payouts, 15.5 ADA; weekly or per-second over a year, 53 payouts, 116.3 ADA.
- **D11 Protocol fee.**
  - Taken once, on create, from the payer: `floor(total * fee_bps / 10000)` of the streamed asset, paid to the treasury. When that rounds to 0, no treasury output is required.
  - `fee_bps` ≤ 100 and the treasury address come from a ContractsLibrary settings UTxO read as a reference input (`current = FeeConfig { fee_bps, treasury }`).
  - Changes use the library's delayed apply (D24).
  - Payouts carry no fee, so the payee receives everything earned.
- **D12 Address.** A stream box address is the stream script payment credential plus any stake credential the payer chooses at create, usually their own, or none. The contract does not check the stake part at create, and continuing outputs keep the exact address.
- **D13 Registration.** The stream script's stake credential is registered once at deploy. The publish handler allows that and nothing else. Registration uses the Conway certificate with a deposit (Mesh `registerStakeCertificate`), which needs the script witness; the legacy certificate without a deposit skips the script in Conway and is removed in Dijkstra.
- **D14 One asset per create transaction.** A batch of streams shares one asset.

- **D21 Unlocked pay is final.** No action lowers `withdrawable(t) - paid` or `earned(t) - paid` at the action's own time. A pause or a top-up changes only the future, and a cancel pays at least everything unlocked.
- **D22 Submitter tip** (cut-if-late). A payout may pay its submitter up to `TIP_LOVELACE` from each stream's own reserve, in any output or toward the network fee. The contract cannot tell a tip output from the submitter's change, so it limits the amount, not the output.
  - Each stream in it adds at most `TIP_LOVELACE` from its own reserve. Starting value: 0.1 ADA; #18 measures and sets the final one.
  - A stream pays out, and so tips, at most once per payout interval (D9). Intervals missed by a late keeper are paid in one payout with one tip.
  - Anyone who submits a payout is paid for it, so payouts do not depend on one operator.
- **D23 Automatic payout is the default.** A payout sends what has unlocked straight to the payee's address. A payee's own claim is a fallback.
- **D24 Fee change notice.** Settings changes apply no sooner than 24 hours after they are proposed, through the library's `next` and `next_apply`. #12 checks whether the library enforces a minimum delay on chain. If it does not, the 24 hours is a deployment rule and the README says so. A stream's fee is fixed at create and never changes.

### Off-chain and app
- **D15 Providers.**
  - Devnet: Yaci DevKit.
  - Preprod: Koios through Mesh `KoiosProvider` (`@meshsdk/core` 2.0.1, which ships `@meshsdk/provider` 1.9.2); a Koios token is optional.
  - No Blockfrost: its preview network closes 15 Dec 2026, preprod 30 Dec 2026 and mainnet 31 Jan 2027.
- **D16 No database and no server.** Reads come from Koios: `credential_utxos`, `address_utxos`, `asset_utxos`, `asset_txs`, `tx_info`, `tx_metadata`. A stream label is CIP-20 metadata on the create transaction.
- **D17 One earned implementation off-chain** (`off-chain/src/earned.ts`), used by the keeper and the app, checked against the Aiken test vectors. It reads the D10 constants from `blueprint/constants.json`, which the on-chain build writes from `constants.ak`.
- **D18 Test stablecoin** tUSD: native-script policy, 6 decimals, devnet and preprod only.
- **D19 App:** React, Vite, TypeScript, Tailwind, Mesh CIP-30 wallet. Static build, started with `just frontend`.
- **D25 Outcome before signing.** The app evaluates every transaction and shows each party's amount and the exact fee before the wallet asks for a signature.
- **D26 Payouts are spread out.** The keeper pays in batches over the 60 minutes after each unlock, sized from #18's measurements.
- **D27 Defaults.** Start now, monthly, 12 periods, payer as guardian. A stream needs four inputs: payee, amount, length and asset.
- **D20 Stated limits:**
  - Amounts and addresses are public.
  - The contract is not audited.
  - Payee lookups scan the script credential's UTxOs.

## Scope
**Cut order if late:**
1. TopUp (#5 part, #15 part)
2. Submitter tip (D22)
3. Payslip export (#22 part)
4. CSV payroll run (#21 part)
5. Protocol fee (D11)

**Never cut:** pause and resume, cancel split, batch payout, automatic payout, tests, preprod deployment.
