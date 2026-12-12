# Demo script

Three minutes, on preprod, against the demo streams in `deployments/preprod.json`. Start the app with `just -f frontend/Justfile dev` and open it before the session.

| Time | Screen | Say |
|---|---|---|
| 0:00 | Slide 1 | Haba streams payments on Cardano. Pay builds up every second, vests each pay period and pays out on its own. |
| 0:20 | Slide 2 | Work is done every day, but pay arrives in lumps, so one side always carries the risk. |
| 0:40 | App home | Every open stream on preprod, read from the chain. Accrued this period, vested and ready to pay, and paid to date, kept apart. |
| 1:00 | Stream "Haba demo: every epoch" | 1,000 tUSDCx vested at the epoch boundary and reached the payee on 12 Dec with no claim. The card shows what the payee gets if the payer cancels now. |
| 1:30 | Stream "Haba demo: paused then resumed" | The guardian or payer can pause. Earned pay stays the payee's. Resume picks up where it stopped. |
| 1:50 | View on explorer | The escrow, its ID token and the payout transaction on preprod. |
| 2:10 | Slide 9 | 0.5% once, at create, capped at 1% by the contract. Payouts are free, and payout agents are paid from each stream's own deposit. |
| 2:35 | Slide 11 | Unaudited, and the known limits are in SECURITY.md. Next is an audit, an indexer and mainnet pilots. |
| 2:50 | Slide 12 | Close. |

Stream pages: `/s/<id>` with the IDs from the `demo-created` event in `deployments/preprod.history.jsonl`.
