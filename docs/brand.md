# Brand

How Haba describes itself. The README, the docs and the pitch follow this page. The app's own words are in [`app-design.md`](app-design.md).

## Name
Haba is Swahili for "a little". It comes from the proverb *haba na haba hujaza kibaba*: little by little fills the pot. A payment stream works the same way: pay builds up every second until the period's pay is there.

## What Haba is
**One line:** Haba streams payments on Cardano. Pay builds up every second, vests each pay period and pays out on its own.

**Category:** payment streams. Payroll is one use, not the category.

**What it carries:** ADA or any Cardano native token (`is_ada` in `on-chain/lib/haba/escrow.ak`, tests `create_ada_payment_stream` and `cancel_ada_payment_stream_after_a_payout`). The devnet and preprod use tUSDCx, a test stablecoin (D18).

## Who it serves
- **Payers:** anyone who owes money that is earned over time. A wallet, a multisig, a smart wallet or a DAO (D8).
- **Payees:** anyone with a Cardano address. Pay arrives at that address without a claim (D23).
- **Payout agents:** anyone. Submitting a due payout earns the agent fee (D22).

Uses the product supports today:

| Use | Feature |
|---|---|
| Salaries, retainers, grants and vesting | Scheduled streams: pay builds up every second and vests each pay period, from every second to monthly (D6). The payer can top up to extend one |
| Shift, freelance and contract hours | Hourly streams: the payer funds a number of hours at a set rate; the payee clocks in and out from their own wallet and earns only while clocked in. An open session counts for at most 24 hours, and unworked funds go back to the payer at the end date (D29) |
| Many people at once | One CSV file, up to 19 streams per create transaction, one asset per file (D14) |
| Contributors paid by a DAO or multisig | Any role can be a script credential (D8) |
| A neutral third party | An optional guardian who can pause, resume or cancel |

## What Haba holds to
Each one costs something and is enforced in a named place.

**1. Earned pay is final.** The payer can pause or end a stream at any time, but never take back what the payee has earned.
*Costs us:* a payer cannot undo a stream they regret. A cancel always pays the payee to the second.
*Enforced:* D21, the spend handler, and the `reject_` tests in `on-chain/lib/haba/spend.test.ak`.

**2. Pay arrives without anyone asking.** Vested pay goes to the payee's address on schedule, and anyone can send it.
*Costs us:* each stream locks a refundable ADA deposit to fund its payouts (D10), and the agent fee comes from it (D22).
*Enforced:* D9, D23, the payout agent (`off-chain/src/agent.ts`) and the `Payout agent` workflow.

**3. The chain is the record.** No server and no database. Every figure is computed from the stream's terms and the time.
*Costs us:* no accounts, no email notices, nothing the chain cannot answer.
*Enforced:* D16, D17.

**4. Say what is not done.** Limits and open findings are written down next to the features.
*Costs us:* a reviewer reads our weak points before our strong ones.
*Enforced:* D20 and [`SECURITY.md`](../SECURITY.md).

## Voice
| Trait | Means | Does not mean |
|---|---|---|
| Plain | Short sentences, everyday words: pay, earned, paid | Simplified to the point of being wrong |
| Exact | Numbers with units, a decision number or a file for every rule | Jargon for its own sake |
| Calm | States what happens, including what can go wrong | Hype, superlatives, exclamation marks |

## Words
| Use | Avoid | Why |
|---|---|---|
| payment stream, stream | payroll app, payroll protocol | Payroll is one use; streams carry any pay earned over time |
| any Cardano native token, ADA | stablecoin-only | The contract takes ADA or any native token |
| payer, payee, guardian, payout agent | employer, employee, worker | A payer may be a DAO; a payee may be a contractor or a project |
| earned, vested, paid | balance, counter | The chain stores terms, not a balance |
| payout, payout agent | payday | Project naming rule |
| "not audited", "preprod only" | "secure", "safe", "trustless" | Claims we cannot prove yet |

## Proof
- Live on preprod since 12 Dec 2026: four demo streams created in one transaction and paid in one payout (README, Preprod).
- 140 on-chain tests, 6 of them property tests (`aiken check`).
- The payout agent runs on preprod every 15 minutes from a GitHub workflow.
