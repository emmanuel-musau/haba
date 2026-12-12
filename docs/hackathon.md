# Hackathon

DevEx Hackathon by alwaystrue and IOG, 10 to 13 Dec 2026. Rules: https://alwaystrue.io/hackathon and https://alwaystrue.io/terms-hackathon.

## Deadlines (EAT, UTC+3)
| What | When |
|---|---|
| Submission | 13 Dec, 21:00 (18:00 UTC) |
| Pitch PDF | 15 Dec |

## Requirements
- Public repo created after 12:00 UTC on 10 Dec; the first commit is the cardano-init scaffold.
- The README names the team members and gives an overview of the project.
- Uses ContractsLibrary (Aiken on-chain, MeshJS off-chain).
- `just build` and `just test` pass, devnet end-to-end tests included, with the team's own tests for its validators.
- Validators deployed to preprod; addresses and policy IDs in the README.
- The frontend runs against preprod with one command documented in the README, ships a `.env.example`, and accepts an externally provided Blockfrost or Koios preprod key.
- No text in the repo aimed at automated reviewers.
- The final form takes the repository URL, the final commit SHA and, optionally, a hosted frontend URL. Only that commit is judged.
- The pitch PDF, showing possible profitability, is uploaded to the repo by 15 Dec 18:00 UTC.

## Judging
Technical execution, innovation, completion, security, and use of the required tools. The pitch weighs profitability.

## Milestones
| Milestone | Due (EAT) | Issues |
|---|---|---|
| M1 Contract | Fri 11 Dec, 18:00 | #1 to #8 |
| M2 Transactions | Sat 12 Dec, 12:00 | #9 to #18, #46 |
| M3 App | Sun 13 Dec, 10:00 | #19 to #24 |
| M4 Ship | Sun 13 Dec, 19:00 | #25 to #28 |
| M5 Pitch | Tue 15 Dec | #29 |
| M6 Post-hackathon | after the hackathon | #47 |

The pitch session time on 15 Dec is not yet announced; M5's due time is a placeholder.
