# Pitch script

Ten minutes, then ten minutes of questions. Live on preprod against the demo streams in `deployments/preprod.json`. Start the app with `just -f frontend/Justfile dev` and open it before the session. If the app fails, show slide 5.

| Time | Screen | Say |
|---|---|---|
| 0:00 | Slide 1 | Haba streams payments on Cardano. Pay builds up every second, vests each pay period and pays out on its own. Haba na haba hujaza kibaba: little by little fills the pot. |
| 0:40 | Slide 2 | Work is done every day, but pay arrives in lumps. Until payday the payee carries the risk; with prepayment the payer does. Cardano holds about $55.6M in stablecoins, and none of the four Catalyst payroll proposals was funded. |
| 1:30 | Slide 3 | Four rules. Earned pay is final. Pay arrives without a claim. The chain is the only record, with no server. Every limit is written into the contract. |
| 2:15 | Slide 4 | Two kinds. Scheduled: per second, weekly, every epoch or monthly, with top-ups. Hourly: clock in and out, capped at 24 hours a session, unworked funds go back to the payer. |
| 3:00 | App home | Every open stream on preprod, read from the chain. Accrued this period, vested and ready to pay, and paid to date, kept apart. |
| 3:30 | Stream "Haba demo: every epoch" | 1,000 tUSDCx vested at the epoch boundary and reached the payee on 12 Dec with no claim. The card shows what the payee gets if the payer cancels now. |
| 4:15 | Stream "Haba demo: paused then resumed" | The guardian or payer can pause. Earned pay stays the payee's. Resume picks up where it stopped. |
| 4:45 | View on explorer | The escrow, its ID token and the payout transaction on preprod. |
| 5:00 | Slide 9 | 0.5% once, at create, capped at 1% by the contract, with 24 hours' notice before any change. Payouts are free; payout agents are paid from each stream's own deposit. No servers means almost no running cost. $10M streamed a year is $50,000. |
| 6:15 | Slide 10 | First users already pay people over time. A $60,000 maintainer contract pays a $300 fee and the maintainer is paid every epoch. I am a maintainer paid on a contract; I built this to be paid this way. |
| 7:15 | Slide 11 | Pilots first, then programmes that bring many streams at once, then apps that build on the open contract. Revenue grows with value streamed, not headcount. |
| 8:15 | Slide 8 | 140 on-chain tests, 41 end-to-end tests on a local chain, 37 app tests, seven streams open on preprod. |
| 8:45 | Slide 12 | Unaudited, and the known limits are written down. Next: audit, public indexer, mainnet pilots. |
| 9:30 | Slide 13 | Pay that is earned every second should be paid that way. |

Skip slides 6 and 7 in the talk; keep them for questions on Cardano fit and ContractsLibrary.

Stream pages: `/s/<id>` with the IDs from the `demo-created` event in `deployments/preprod.history.jsonl`.
