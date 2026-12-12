# Measurements

The numbers below come from `just -f off-chain/Justfile measure` (`off-chain/scripts/measure.ts`) on a Yaci devnet, for the payment stream script with hash `b62ee03ade8e84f6c259572ea3481cf8845cfb8a3939c514b4bd3dbf` (8,866 bytes as a reference script). The script builds every transaction with the real builders, submits it, and recomputes its fee and execution units under the preprod and mainnet protocol parameters and cost models read from Koios. All three networks agree on every transaction: the devnet's PlutusV3 cost model has the same 350 entries as mainnet's, and the parameters that set fees are equal (44 and 155,381 lovelace, 0.0577 per memory unit, 0.0000721 per step, 15 lovelace per reference script byte, 4,310 lovelace per UTxO byte, 16,384-byte transactions with 16.5M memory and 10B steps; preprod allows 17.5M memory).

Run it again after any change to the validator, the datum or the builders, with a devnet up (`just -f devnet/Justfile dev`).

## Worst case

Every user-paid number is measured on the widest outputs a payment stream can make:

- the payer and guardian are script credentials, the payee and `refund_to` are base addresses (57 bytes, the longest: a pointer address is at most 40 bytes, since the ledger holds a pointer as a 32-bit slot and two 16-bit indexes, `Credential.hs:233`; a Byron address cannot appear in a payment stream transaction, since the ledger refuses it in a Plutus V2 or V3 context, `ByronTxOutInContext` in Babbage `TxInfo.hs:156`, used by Conway `TxInfo.hs:372`)
- the streamed asset has a 32-byte name, and every integer in the datum is 2^63 − 1, with a clocked kind and an open session
- the escrow address carries a stake credential and the escrow holds the full asset and the ID token

A datum with integers beyond 64 bits is the payer's own choice: it costs the payer more ADA at create, and the payee can still cancel it.

## Minimum ADA

The ledger requires `(160 + output bytes) × utxoCostPerByte` in every output. The node accepted each widest output at its minimum and refused it at one lovelace less (the ledger's reason for such an output is `BabbageOutputTooSmallUTxO`).

| Output | Minimum at 4,310/byte | At 6,500/byte | Constant | Margin |
|---|---|---|---|---|
| Escrow | 3,331,630 | 5,024,500 | `min_reserve` 5,024,500 | 1,692,870 (51%) |
| Token payee output | 1,482,640 | 2,236,000 | `max_output_lovelace` 2,236,000 | 753,360 (51%) |

Both constants are the minimum at 6,500 lovelace per byte, the highest `utxoCostPerByte` that guardrail UCPB-02 of mainnet's enacted constitution allows. A parameter change within the constitution then never leaves an escrow unable to make its last payout or a cancel that owes pay. The margin is locked, not spent: what the payouts do not use returns to `refund_to`. `off-chain/src/constants.test.ts` fails if either constant falls below the widest output's minimum at 6,500.

## Execution units and fees

One payment stream per transaction, except where stated:

| Transaction | Size (bytes) | Memory | Steps | Fee (lovelace) |
|---|---|---|---|---|
| Create, clocked | 1,585 | 542,443 | 196,321,340 | 403,565 |
| Create, 3 payment streams | 2,888 | 1,367,702 | 488,170,352 | 529,557 |
| Pause | 1,083 | 174,282 | 68,900,422 | 351,047 |
| Resume | 1,075 | 190,424 | 73,312,260 | 351,945 |
| Top up | 1,217 | 799,617 | 300,135,253 | 409,697 |
| Cancel | 965 | 359,094 | 121,128,516 | 360,285 |
| Clock in | 1,096 | 202,521 | 77,085,609 | 353,839 |
| Clock out | 1,096 | 240,712 | 91,565,082 | 357,086 |
| Payout, continuing | 1,280 | 822,072 | 299,803,205 | 413,741 |
| Payout, last | 904 | 575,936 | 197,947,708 | 375,651 |

Every transaction that runs the script pays the reference script fee, 8,866 × 15 = 132,990 lovelace. In a payout the withdraw-zero handler does most of the work (758,519 memory of 822,072).

## Batch limits

| Batch | Largest that fits | What stops the next one |
|---|---|---|
| Create | 19 | memory: 20 need 16,928,099 |
| Payout, continuing | 11 | memory: 12 need 16,592,193 |
| Payout, last | 20 | memory: 21 need 17,576,827 |

Network fee per payment stream in a payout:

| Payment streams | 1 | 2 | 4 | 6 | 7 | 8 | 9 | 10 | 11 |
|---|---|---|---|---|---|---|---|---|---|
| Continuing | 413,741 | 261,440 | 192,293 | 174,658 | 171,910 | 171,016 | 171,359 | 172,566 | 174,420 |
| Last | 375,241 | 217,369 | 140,448 | 117,477 | 111,636 | 107,681 | 104,983 | 103,165 | 101,986 |

`payout` sends at most 8 payment streams per transaction by default: the lowest fee per payment stream for continuing payouts, at 56% of the memory limit.

## Agent fee

`agent_fee_lovelace` is 413,741, the network fee of a payout of one widest payment stream. Every measured payout of widest payment streams, of any size and mix, costs at most that per payment stream, so a payout agent is never out of pocket on the transaction itself; on a batch of 8 it keeps 242,725 per payment stream. A payout agent that spends several inputs of its own pays about 44 lovelace per extra byte beyond this.

## What a payment stream costs its payer

12,000 tUSDCx paid monthly over a year, 13 payouts, to a base address:

| | Lovelace |
|---|---|
| Reserve locked at create (`reserve_required`) | 39,471,133 |
| Agent fees, 13 × 413,741 | 5,378,633 |
| ADA carried by the 13 payee outputs, 1,366,270 each, received by the payee | 17,761,510 |
| Returned to `refund_to` at the end | 16,330,990 |
| Create network fee (one payment stream, 64-byte label) | 405,560 |
| ADA in the protocol fee's treasury output | 1,163,700 |

The payer also pays the protocol fee, `floor(total × fee_bps / 10000)` tUSDCx. Of the 24.7 ADA the payer does not get back, 17.8 ADA reaches the payee with the pay.

An ADA payment stream's payee outputs carry only the pay, so the payer spends the agent fees and the create fee, and the treasury output holds the protocol fee itself or the minimum ADA when that is larger.
