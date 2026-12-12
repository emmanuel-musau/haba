# Design

## Product
Haba streams pay on Cardano in ADA or any native token, from any payer to any Cardano address. Pay builds up every second and vests each pay period. Payouts run automatically and anyone can submit them, and the payer can pause or end a payment stream but never take back pay that is already earned.

## How it works
### Pieces
| Piece | Role |
|---|---|
| Payment stream escrow | A UTxO at the payment stream script holding the streamed asset, an ADA reserve and one payment stream ID token |
| Payment stream script | `validators/payment_stream.ak`: the rules for every escrow |
| Payment stream ID token | Proves an escrow is a genuine payment stream; burned when the payment stream ends |
| Payer | Funds the payment stream; can pause, resume, top up and cancel |
| Guardian | Optional; can pause, resume and cancel |
| Payee | Any Cardano address; can cancel, and clocks in and out of a clocked payment stream (D29) |
| Payout agent | Stateless script that pays vested pay; anyone can run it and earn the agent fee |
| Settings | ContractsLibrary settings UTxO holding the fee rate and treasury |

Any role that authorises (payer, guardian, payee) is a `Credential`: a key, a native multisig, a ContractsLibrary smart wallet or a DAO.

### Transactions
| Transaction | Signed by | Effect |
|---|---|---|
| Create | Payer | Locks funds and reserve in one escrow per payment stream, mints each payment stream ID, pays the protocol fee |
| Payout | Anyone | Pays each payment stream's vested pay to its payee, optionally an agent fee to the payout agent; the last payout burns the ID and returns the reserve |
| Pause | Payer or guardian | Stops earning from the pause time |
| Resume | Payer or guardian | Restarts earning; the end moves later by the paused time after the payment stream started |
| Clock in | Payee | Clocked payment streams only: starts earning, for at most 24 hours (D29) |
| Clock out | Payee | Clocked payment streams only: stops earning (D29) |
| Top up | Payer | Adds funds and extends the end |
| Cancel | Payer, guardian or payee | Pays everything earned to the second to the payee, returns the rest and the reserve to the payer, burns the ID |
| Deploy | Operator, once per network | Launches settings, publishes the reference script, registers the payment stream stake credential |

### Earned and vested
The chain stores terms, not a balance. Every number is computed from the datum and a time.

Example: 12,000 over 12 monthly periods, day 45, one payout so far:

| | Amount |
|---|---|
| Earned (rises every second) | about 1,479 |
| Vested (at the end of month 1) | 1,000 |
| Paid | 1,000 |
| Payable now | 0; the next 1,000 vests at the end of month 2 |
| Paid on cancel today | about 479 more |

The contract reads time from the transaction's validity range (D7). The app runs the same formula with the device clock for display.

### Scripts
| Script | Source | Purpose |
|---|---|---|
| `payment_stream` | Ours | `mint` (create, close), `spend` (pause, resume, clock in, clock out, top up, cancel, payout hand-off), `withdraw` (batched payout), `publish` (stake registration) |
| Settings | ContractsLibrary, unchanged | Fee rate and treasury, read as a reference input |
| tUSDCx | Native script | Test stablecoin, devnet and preprod only |

## Decisions
Issues cite these by number.

### On-chain
- **D1 One payment stream, one UTxO.** A payment stream is a UTxO at the payment stream script holding the streamed asset, an ADA reserve and one payment stream ID token. Nothing else is held.
- **D2 One validator, four handlers.** `validators/payment_stream.ak` has `mint`, `spend`, `withdraw` and `publish` handlers sharing one script hash: the payment credential of every payment stream address, the ID token policy and the stake credential that validates batched payouts. Parameters: the ContractsLibrary settings policy ID and token name (the library requires these as parameters, `settings/utils.ak`).
- **D3 Payment stream ID.** Minted under the payment stream policy on create. Name = `blake2b_256(serialise((seed, i)))`, where `seed` is an output reference the create transaction spends (named in the redeemer) and `i` is the payment stream's position among the transaction's new payment streams.
- **D4 Datum** `PaymentStreamDatum`, inline only:
  - `payer: Credential` (authorises pause, resume, top up, cancel)
  - `refund_to: Address` (receives unearned funds and the reserve)
  - `payee: Address`
  - `guardian: Option<Credential>`
  - `asset: VestedAsset` (ContractsLibrary type: policy, name, total; ADA is the empty policy)
  - `start: Int`, `end: Int`, `pay_period: Int` (POSIX ms)
  - `paused_at: Option<Int>`, `paused_for: Int` (ms)
  - `paid_periods: Int` (payout periods already paid)
  - `paid: Int` (amount of the asset paid out so far)
  - `kind`: `Continuous` or `Clocked { work_ms, clocked_in_at }` (D29)
  
  Only `asset.total`, `end`, `paused_at`, `paused_for`, `paid_periods`, `paid` and a clocked payment stream's `clocked_in_at` ever change. An escrow always holds `total − paid` of the asset, so for ADA payment streams the reserve is the lovelace beyond that.
- **D5 Earned and vested.** `length = end - start`. `accrual_time(t) = min(t, paused_at ? t) - start - paused_for`, clamped to `[0, length]`.
  - `earned(t)`: `total` when `accrual_time >= length`, otherwise `vested_quantity(total, 0, length, accrual_time)` (ContractsLibrary `vesting/linear`, floors). It rises every second.
  - `vested(t)`: the same with `accrual_time - accrual_time % pay_period` in place of `accrual_time`, so it rises once per pay period.
  - Both stay constant while paused. Both equal `total` at the effective end, `end + paused_for`.
- **D6 Pay period.** `0 < pay_period <= length`. Payouts take `vested`; Cancel pays `earned`.
  - Presets: every second (`pay_period = 1000`), weekly, every epoch, and monthly (`length / 12` for 12 periods).
  - Every epoch: `pay_period` is one epoch of the network (5 days on preprod and mainnet) and the payment stream starts at the first epoch boundary after now, so pay vests at each epoch boundary and is paid once per epoch. `epochSchedule` in `off-chain/src/earned.ts` gives `start`, `end` and `pay_period` from the network's slot clock.
  - Equal pay periods drift from calendar dates by up to about two days, and the UI says so.
- **D7 Time.** The validity range is finite and at most 600,000 ms wide. Payout and Resume read the lower bound; Pause and Cancel read the upper bound. Each choice favours the payee. A payee's clock in and clock out favour the payer instead (D29). The off-chain builders use the full width by default, and start the range no later than the chain tip, since the node checks the lower bound against the tip's slot and the last block is often tens of seconds old. The devnet's stability window is 300 s (k = 100, f = 1), so the node can refuse an upper bound more than 300 s out and its tests use narrower ranges.
- **D8 Roles** use `contracts_library/authorization.is_authorized`, so any role can be a key, a native multisig, a smart wallet or a DAO.
  - Pause, Resume: payer or guardian
  - Clock in, clock out: the payee's payment credential, clocked payment streams only (D29)
  - TopUp: payer
  - Cancel: payer, guardian, or the payee's payment credential
  - No role or address may be the payment stream script itself: a payout's withdrawal would authorise it, and outputs sent to it cannot be spent. The contract does not refuse it; `createStreams` does
  - `off-chain/src/control.ts` builds each action, and `createStreams` the create, authorised by the wallet's key or by a script credential's withdrawal of 0 (`authorizer`), whose stake credential `registerAuthorizer` registers once. Registering runs a Plutus authorizer under its publish purpose, with `registerRedeemer` when given, so the script must accept that purpose. A script payer names its `refundTo` address. Devnet tests cover a 2-of-3 native multisig and a Plutus authorizer. Clock in and clock out default to a 2-minute range, since the payee loses at most its width (D29)
- **D9 Payout.** Anyone may submit. The spend handler only checks that the payment stream script's withdrawal is in the transaction. The withdraw handler validates every payment stream input spent with `Payout`, found by its redeemer in the transaction, and needs at least one:
  - the payout is due: `payout_period(lower) > paid_periods` and pay has vested since the last payout, or everything has vested. `payout_period` counts whole payout intervals of accrual time, where the interval is `max(pay_period, 5 days)` (`min_payout_interval_ms`, one epoch on preprod and mainnet)
  - amount = vested − `paid`, so one payout pays everything vested
  - the continuing datum sets `paid_periods = payout_period(lower)` and adds the amount to `paid`
  - one payee output per payment stream, with an inline datum equal to the payment stream ID (stops double satisfaction)
  - the continuing output has the same address, datum and token, and the rest of the asset
  - when nothing is left: no continuing output, the token is burned and the reserve goes to `refund_to` in an output whose inline datum is the payment stream ID
  - `payout` (`off-chain/src/payout.ts`) pays every due escrow it is given, one script version per transaction and at most `maxPerTx` escrows each, 8 by default, the batch with the lowest network fee per payment stream ([measurements](measurements.md))
- **D10 ADA reserve.**
  - Each escrow holds at least `reserve_required` lovelace beyond any streamed ADA: `MIN_RESERVE` plus `(MAX_OUTPUT_LOVELACE + AGENT_FEE_LOVELACE)` for each payout it can still make, `length / interval + 1 − paid_periods`. Every payout of the payment stream's life is funded at create, and what is left returns to `refund_to`.
  - In a payout, each escrow loses at most the lovelace in its own payee and refund outputs plus `AGENT_FEE_LOVELACE`. The difference is the agent fee (D22); beyond it, escrows never pay the network fee, and one escrow's reserve never covers another's.
  - Each payee output holds at most `MAX_OUTPUT_LOVELACE` beyond the pay itself, so the cap limits the ADA carried with a token payout, and an ADA payment stream can still pay any amount.
  - Cancel follows the same rules: the payee output and the refund output both carry the payment stream ID as their inline datum, the payee output holds at most `MAX_OUTPUT_LOVELACE` beyond any ADA pay, and the two outputs together hold at least the escrow's lovelace.
  - The constants live in one module (`on-chain/lib/haba/constants.ak`): `MIN_RESERVE` 5,024,500 lovelace and `MAX_OUTPUT_LOVELACE` 2,236,000, the minimum ADA of the widest escrow and the widest payee output at 6,500 lovelace per byte, the highest UTxO cost the constitution's guardrail UCPB-02 allows ([measurements](measurements.md)).
  - Example reserves: monthly over a year, 13 payouts, 39.5 ADA; weekly over a year, 53 payouts, 145.5 ADA; every epoch or per-second over a year, 74 payouts, 201.1 ADA; per-second over 30 days, 7 payouts, 23.6 ADA.
- **D11 Protocol fee.**
  - Taken once, on create, from the payer: `floor(total * fee_bps / 10000)` of the streamed asset, paid to the treasury. When that rounds to 0, no treasury output is required.
  - `fee_bps` ≤ 100 and the treasury address come from a ContractsLibrary settings UTxO read as a reference input (`current = FeeConfig { fee_bps, treasury }`).
  - Changes use the library's delayed apply (D24).
  - Payouts carry no fee, so the payee receives everything earned.
- **D12 Address.** A payment stream escrow address is the payment stream script payment credential plus any stake credential the payer chooses at create, usually their own, or none. The contract does not check the stake part at create, and continuing outputs keep the exact address. `createStreams` (`off-chain/src/create.ts`) uses the stake credential of the `refundTo` address, the payer wallet's address by default, or none when it has none.
- **D13 Registration.** Each payment stream script version's stake credential is registered once at deploy. The publish handler allows that, and deregistration only in a transaction that burns the settings NFT, which only the settings Close by `apply_auth` can do. Nothing else. Registration uses the Conway certificate with a deposit (Mesh `registerStakeCertificate`), which needs the script witness; the legacy certificate without a deposit skips the script in Conway and is removed in Dijkstra. Deploy publishes each payment stream script version once as a reference script at a native `sig` script of the deployer's key (D28). `retire` (`off-chain/src/deploy.ts`) closes the settings and deregisters every version's credential in one transaction, since after the burn none can be deregistered, then reclaims every reference script in a second, returning all the deposits. After it, no payment stream can be created, and payouts of payment streams still open stop until anyone registers the credentials again; cancels still work.
- **D14 One asset per create transaction.** A batch of payment streams shares one asset.
- **D29 Clocked payment streams** (#46, cut-if-late; the app side is #47). A payment stream that earns only while its payee is clocked in.
  - `kind` in the datum is `Continuous` (every payment stream so far) or `Clocked { work_ms, clocked_in_at: Option<Int> }`, fixed at create. `total` pays for `work_ms` of work, so the hourly rate is `total / work_ms × 3,600,000`.
  - `start` and `end` are the dates the payee may clock in between. `pay_period` is 1000, so `vested` equals `earned`.
  - Create leaves it clocked out: `paused_at = start`, `paused_for = 0`, `clocked_in_at = None`.
  - Clock in is Resume and clock out is Pause, signed by the payee's payment credential; clock in also sets `clocked_in_at`, clock out clears it. A clock out never leaves `earned` below `paid`, since a payout may already have paid up to a later time than the clock out's lower bound. The payer and guardian can still pause, which clocks the payee out.
  - Time favours the payer, since the payee picks the validity range: clock in reads the upper bound and clock out the lower bound, so the payee never gains time and loses at most the range's width (D7).
  - `accrual_time` is the worked time: D5's formula with the open session ending at `min(t, clocked_in_at + 24 h, end)`, clamped to `[0, work_ms]`. A session left open stops counting after 24 hours; the next clock in or clock out records it as ended there.
  - Clock in needs `start <= lower bound` and `upper bound < end`, and either no open session or one past its 24 hours.
  - Payouts keep D9 and D10 with real time in place of accrual time: `payout_period(t) = (min(t, end) - start) / payout_interval`, so the payout agent pays the worked time every 5 days when there is new pay, and the reserve formula is unchanged. A payout at or after `end` is the last: it pays what was earned, returns the unearned funds and the reserve to `refund_to`, and burns the ID.
  - Cancel splits as D9. TopUp does not apply to clocked payment streams.

- **D21 Vested pay is final.** No action lowers `vested(t) - paid` or `earned(t) - paid` at the action's own time. A pause or a top-up changes only the future, and a cancel pays at least everything vested.
- **D22 Agent fee** (cut-if-late). A payout may pay its payout agent up to `AGENT_FEE_LOVELACE` from each payment stream's own reserve, in any output or toward the network fee. The contract cannot tell an agent fee output from the payout agent's change, so it limits the amount, not the output.
  - Each payment stream in it adds at most `AGENT_FEE_LOVELACE` from its own reserve: 413,741 lovelace, the network fee of a payout of one widest payment stream, so no payout costs its agent more than it earns ([measurements](measurements.md)).
  - A payment stream pays out, and so pays an agent fee, at most once per payout interval (D9). Intervals missed by a late payout agent are paid in one payout with one agent fee.
  - Anyone who submits a payout is paid for it, so payouts do not depend on one operator.
- **D23 Automatic payout is the default.** A payout sends what has vested straight to the payee's address. A payee's own claim is a fallback.
- **D24 Fee change notice.** Settings changes apply no sooner than 24 hours after they are proposed, through the library's `next` and `next_apply`. The library enforces the delay on chain: a proposal needs `next_apply >= upper bound + apply_delay` (`contracts_library/settings/spend.ak:52`) and an apply needs its lower bound at or after `next_apply` (`spend.ak:86`). `apply_delay` is a settings script parameter with no floor (`spend.ak:28`), so `just deploy` sets it to 86,400,000 ms on preprod and 60,000 ms on the devnet, so a change can be tried end to end there. `just deploy <network> propose --fee-bps N [--treasury ADDR]` and `just deploy <network> apply` make the change. The settings output holds 2.5 ADA: the library's 1.5 ADA launch default is below the minimum for a datum with a pending change (1,905,020 lovelace with two base addresses), and propose keeps the output's value. A payment stream's fee is fixed at create and never changes.

### Off-chain and app
- **D15 Providers.**
  - Devnet: Yaci DevKit.
  - Preprod: Koios through Mesh `KoiosProvider` (`@meshsdk/core` 2.0.1, which ships `@meshsdk/provider` 1.9.2); a Koios token is optional.
  - No Blockfrost: its preview network closes 15 Dec 2026, preprod 30 Dec 2026 and mainnet 31 Jan 2027.
- **D16 No database and no server.** The reads in `off-chain/src/reads.ts` come from Koios: `credential_utxos`, `asset_utxos`, `asset_txs` with `_history` (which includes the burn), and `tx_info` for each transaction's inputs, outputs, redeemers and metadata. A payment stream label is CIP-20 metadata on the create transaction: line `i` of `msg` labels the payment stream at position `i` (D3), empty when it has none, so a label is at most 64 bytes.
  - A payer's, a payee's and a guardian's payment streams come from the script credentials' UTxOs, filtered by datum (D20). The escrow address carries the stake credential of `refund_to`, not the payer's (D12), so it cannot find a payer's escrows.
  - A payment stream's history is its transactions in the order each spends the last one's escrow, each with its action (Create, or the escrow's spend redeemer) and the streamed asset the payee's address received in outputs tagged with the ID.
  - On the devnet Yaci Store answers the same reads: a payment credential is queried as a bech32 `addr_vkh`, the burn comes from `assets/{unit}/history` because `assets/{unit}/transactions` leaves it out, and redeemer data from `scripts/datum/{hash}`.
- **D17 One earned implementation off-chain** (`off-chain/src/earned.ts`), used by the payout agent and the app, checked against the Aiken test vectors. It reads the D10 constants from `blueprint/constants.json`, which the on-chain build writes from `constants.ak`.
- **D18 Test stablecoin** tUSDCx: a native-script policy signed by the issuing wallet's key, 6 decimals, devnet and preprod only. It is Haba's own test token, not Circle's USDCx.
- **D19 App:** React, Vite, TypeScript, Tailwind, Mesh CIP-30 wallet. Static build, started with `just frontend`.
  - Koios returns `access-control-allow-origin` only to its own origins, so a browser on any other origin cannot read its answers. The app reads Koios at its own `/koios`, which forwards to Koios without an Authorization header (`createProvider` with `url`): the Vite server does it locally and `frontend/vercel.json` when hosted on Vercel.
- **D30 App design** (#19): [`app-design.md`](app-design.md) holds the visual system, screens, states and copy. The UI speaks payroll: accrued (D5's earned), vested, paid, payable now, refundable ADA deposit (D10's reserve), add funds (TopUp), withdraw (a payee's own payout), reference (D16's label), and scheduled or hourly streams (D29's kind). It never names the network.
- **D25 Outcome before signing.** The app evaluates every transaction and shows each party's amount and the exact fee before the wallet asks for a signature.
  - `send` (`off-chain/src/tx.ts`) hands each built transaction to `Chain.review` before the wallet signs, and the builders label their outputs (`outputLabels` in `off-chain/src/escrow.ts`), so the app reads each party's amount, the deposit and the network fee from the transaction it is about to sign.
- **D26 Payouts are spread out.** The payout agent (`just payout-agent`, `off-chain/src/agent.ts`) pays each payment stream a fixed delay after its payout falls due, the stream ID modulo 60 minutes, so payouts that fall due together spread over the next hour. Batch size comes from #18's measurements.
- **D28 Deployment record.** `deployments/<network>.json` holds the live deployment and `<network>.history.jsonl` every change to it, one event per line; both are committed for preprod and ignored for the devnet.
  - The record has `format: 2`, the settings (policy, address, seed, owner, apply delay, and the fee datum as last read from the chain), the payment stream versions, `current`, the version new payment streams are created under, and `tusdcx`, the test stablecoin policy once `just demo` mints it (D18).
  - A payment stream version is a published payment stream script: its hash, reward address, reference UTxO, registration, and the build it came from (git commit, whether `on-chain/` had uncommitted changes, compiler). The blueprint does not record build options such as the trace level. The root `just deploy` rebuilds the blueprint before deploying, so the published script comes from the working tree's sources, and on preprod deploy refuses sources that differ from the commit. The off-chain recipe on its own uses the blueprint as it stands.
  - A build whose script hash is new becomes the next version. Earlier versions stay registered with their reference scripts, because their payment streams still need them to pay out. A build matching an earlier version makes it `current` again without a transaction.
  - Events: `settings-launched`, `payment-stream-published`, `stake-registered`, `current-version`, `fee-proposed`, `fee-applied`, `retired`, `reset` and `format-upgraded`. `retired` and `reset` keep a snapshot of the record they end. On the devnet, a record whose settings are gone and whose seed is spent is a reset chain: it moves into the history and a fresh deployment starts. On preprod that stops deploy instead.
  - A record in an older format is upgraded when it is read and the upgrade is recorded: format 1 named the versions `streams`.
  - The first launch sets the treasury from `TREASURY_ADDRESS` in `off-chain/.env`, or to the deploy wallet's address when it is blank; the deploy wallet's key is always the owner. After launch only propose and apply change the treasury, and deploy warns when `TREASURY_ADDRESS` differs from the one on chain.
  - `just deploy <network> status` shows the record next to the chain: the fee datum, and each version's reference script and registration.
- **D27 Defaults.** Start now, monthly, 12 periods, payer as guardian. A payment stream needs four inputs: payee, amount, length and asset.
- **D20 Stated limits:**
  - Amounts and addresses are public.
  - The contract is not audited.
  - Payer, payee and guardian lookups scan the script credential's UTxOs.
  - The protocol fee output is not tagged, so two payment stream script versions creating in one transaction can count one treasury output. Fix it before a second version is published or before mainnet. [`SECURITY.md`](../SECURITY.md) lists every known limit.

## Scope
**Cut order if late:**
1. Clocked payment streams (D29, #46)
2. TopUp (#5 part, #15 part)
3. Agent fee (D22)
4. Statement (CSV) export (#22 part)
5. CSV payroll run (#21 part)
6. Protocol fee (D11)

**Never cut:** pause and resume, cancel split, batch payout, automatic payout, tests, preprod deployment.
