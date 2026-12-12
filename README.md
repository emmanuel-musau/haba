# Haba

*Haba na haba hujaza kibaba.* Little by little fills the pot.

Haba streams payments on Cardano. Pay builds up every second, vests at the end of each pay period and pays out on its own. The payer can pause or end a stream at any time, but what the payee has earned is theirs.

A stream carries ADA or any Cardano native token, from any payer to any Cardano address. Use it for anything earned over time:

- salaries and retainers, with pay periods from every second to monthly
- hourly work, where the payee clocks in and out
- contributors paid from a DAO treasury or a multisig, since any role can be a script
- many payees at once, from one CSV file

Haba is not audited and runs on preprod only. See [Security](#security).

## How it works

Each stream is one UTxO at the payment stream script, an escrow. It holds the unpaid funds, a refundable ADA deposit and an ID token that proves it is genuine. The chain stores the terms, not a balance: earned, vested and paid are computed from the terms and the time.

```mermaid
flowchart LR
  Payer -- "Create: lock funds, mint ID,<br/>pay protocol fee" --> Escrow[(Escrow)]
  Settings[["Settings UTxO<br/>fee rate, treasury"]] -. "read at create" .-> Escrow
  Agent["Payout agent<br/>(anyone)"] -- "Payout: earns agent fee" --> Escrow
  Escrow -- "vested pay" --> Payee
  Payer -- "Pause, resume,<br/>top up, cancel" --> Escrow
  Guardian -- "Pause, resume, cancel" --> Escrow
  Escrow -- "Cancel: unearned funds<br/>and deposit" --> Payer
```

A stream is one of two kinds, fixed at create:

- **Scheduled.** Pay builds up every second from the start date to the end date and vests at the end of each pay period. Salaries, retainers, grants and vesting work this way.
- **Hourly.** The payer funds a number of hours at a set rate, between two dates. The payee clocks in and out from their own wallet, and pay builds up only while they are clocked in. A session left open counts for at most 24 hours (`max_session_ms`, `on-chain/lib/haba/constants.ak:17`). Clock in and clock out read the bound of the validity range that favours the payer, so a payee never gains time by choosing it. Payouts send the worked time every 5 days, and at the end date the unworked funds go back to the payer (D29).

| Transaction | Signed by | Effect |
|---|---|---|
| Create | Payer | Locks funds and the deposit in one escrow per stream, mints each stream's ID, pays the protocol fee |
| Payout | Anyone | Sends each stream's vested pay to its payee; the last payout burns the ID and returns the deposit |
| Pause, resume | Payer or guardian | Stops and restarts earning |
| Clock in, clock out | Payee | Hourly streams only: earning runs while the payee is clocked in |
| Top up | Payer | Scheduled streams only: adds funds and extends the end |
| Cancel | Payer, guardian or payee | Pays everything earned to the second to the payee, returns the rest and the deposit to the payer, burns the ID |

The rules every escrow keeps:

- **Earned pay is final.** No action lowers what is vested or earned and not yet paid (D21).
- **Anyone can pay out.** A due payout needs no role's signature, and one transaction pays many streams. A stream pays out at most once every 5 days, one epoch, however short its pay period (D9).
- **Time favours the payee.** Payout, pause, resume and cancel read whichever bound of the validity range is better for the payee, and the range is at most 10 minutes wide (D7). Clock in and clock out are the exception: the payee signs them, so they favour the payer (D29).
- **Each escrow pays only its own outputs.** Payee and refund outputs carry the stream ID, so one output cannot settle two streams (D9).

Every decision, numbered D1 to D30, is in [`docs/design.md`](docs/design.md). The app's screens and copy are in [`docs/app-design.md`](docs/app-design.md), and how Haba describes itself in [`docs/brand.md`](docs/brand.md).

## ContractsLibrary

Haba builds on [ContractsLibrary](https://github.com/input-output-hk/contracts-library-aiken) v0.2.0 and `@contracts-library/meshjs` 0.2.0. Pause and the cancel split are Haba's own, because the library's vesting cannot stop a schedule early ([`docs/references.md`](docs/references.md)).

| Library piece | Used in | For |
|---|---|---|
| `authorization.is_authorized` | `on-chain/lib/haba/context.ak:20` | Payer, guardian and payee checks, so any role can be a key, a multisig, a smart wallet or a DAO |
| `vesting/linear.vested_quantity` | `on-chain/lib/haba/earned.ak:49`, `:64` | Earned and vested, rounded down |
| `vesting/linear.bundle_well_formed`, `vesting/types.VestedAsset` | `on-chain/lib/haba/earned.ak:116`, `types.ak` | The streamed asset and its total |
| Settings validator, `settings/utils.get_settings_datum` | `on-chain/lib/haba/mint.ak:37` | The protocol fee rate and treasury, read from a reference input at create |
| `@contracts-library/meshjs` settings builders | `off-chain/src/deploy.ts` | Launching settings and proposing and applying fee changes, which wait 24 hours (D24) |

## Team

[Emmanuel Mutisya](https://github.com/emmanuel-musau), sole member: contracts, off-chain, app and payout agent.

## Run it

Requirements: [just](https://just.systems), [Aiken](https://aiken-lang.org) v1.1.24, Node.js with npm, and for the devnet tests [Yaci DevKit](https://devkit.yaci.xyz) (`npm install -g @bloxbean/yaci-devkit`). Without Yaci DevKit, `just test` skips the devnet tests.

```bash
cp .env.example .env
just build          # contracts, off-chain and app
just test           # every test, the devnet end-to-end tests last
just frontend       # the app at http://localhost:5173
just payout-agent   # pay out vested pay and earn the agent fee
```

Sections below cover each part.

## Architecture

```
haba/
├── Justfile                    # Task orchestration
├── AGENTS.md                   # Guidance for AI coding agents (CLAUDE.md imports it)
├── on-chain/                   # Aiken
├── off-chain/                  # MeshJS (TypeScript)
├── frontend/                   # The app: React, Vite, Tailwind
├── devnet/                     # Yaci DevKit (TypeScript)
├── blueprint/                  # CIP-57 Plutus blueprint (drop or build plutus.json here)
├── spec/                       # Protocol specification (plain Markdown)
└── README.md
```

## Quick Start

```bash
just build    # Build all components (on-chain first, so the blueprint exists)
just test     # Build the blueprint, then run every component's tests in order
just clean    # Remove build artifacts
```

## Development

`build`, `test`, and `clean` run from the top level. Some components also expose a long-running `dev` — a watch mode, a local devnet, or a REPL. Not every component has one (it's optional), so check with `just -f <dir>/Justfile --list` and run it directly, e.g. `just -f <dir>/Justfile dev`.

When a component provisions a local devnet, its `dev` writes the connection details into `.env` and the off-chain component connects to it automatically; with no local devnet it falls back to Koios (a `KOIOS_TOKEN` is optional). You never wire this by hand — it follows the presence of `INDEXER_URL` in `.env`.

## On-chain: Aiken

The `on-chain/` directory contains the smart contract logic written in Aiken.

```bash
just build-on-chain
just test-on-chain
```

## Off-chain: MeshJS

The `off-chain/` directory contains the transaction building and submission logic written in TypeScript.

```bash
just build-off-chain
just test-off-chain
```

The devnet and preprod stream tUSDCx, a test stablecoin with 6 decimals minted by `mintTusdcx` in `off-chain/src/tusdcx.ts`. It is Haba's own test token, not Circle's USDCx, and only the wallet that minted it can mint more under the same policy.

## Payout agent

Anyone can pay out vested pay and earn the agent fee, up to 413,741 lovelace per payment stream, paid to the wallet that signs. Put a wallet's seed phrase in `MNEMONIC` in `off-chain/.env`, hold a few ADA in it, and run:

```bash
just payout-agent          # every PAYOUT_AGENT_INTERVAL seconds (default 60)
just payout-agent --once   # one pass
```

It pays on the network `.env` points at, using the script versions in `deployments/<network>.json`, and spreads each payout over the hour after it falls due. The `Payout agent` workflow runs `--once` on preprod every 15 minutes with the `PAYOUT_AGENT_MNEMONIC` secret, and `KOIOS_TOKEN` when set.

## App

```bash
cp .env.example .env
cp frontend/.env.example frontend/.env   # optional: KOIOS_TOKEN, your Koios preprod key
just frontend
```

`just frontend` builds the blueprint and opens the app at http://localhost:5173, on the network `CARDANO_NETWORK` names, with the payment streams of `deployments/<network>.json`. Connect a CIP-30 wallet on that network. The app reads the chain from Koios through its own `/koios` path, because Koios answers browsers on other origins without CORS headers. With `KOIOS_TOKEN` set in `frontend/.env`, that forward sends it to Koios, so the key stays on the app server and out of the browser. Without it, Koios is used without a key. `frontend/vercel.json` does the same forward when the app is hosted on Vercel, without a key.

## Preprod

Deployed from commit `e8c2c13` and recorded in [`deployments/preprod.json`](deployments/preprod.json), with every change in [`preprod.history.jsonl`](deployments/preprod.history.jsonl).

| | |
|---|---|
| Payment stream script hash | [`73c636955b1bbedcc0c017100b14b938d42973146e3c7d877ac13221`](https://preprod.cexplorer.io/policy/73c636955b1bbedcc0c017100b14b938d42973146e3c7d877ac13221) |
| Payment stream address | [`addr_test1wpeuvd54tvdmahxqcqt3qzc5hyudg2tnz3hrclv80tqnyggc878tn`](https://preprod.cexplorer.io/address/addr_test1wpeuvd54tvdmahxqcqt3qzc5hyudg2tnz3hrclv80tqnyggc878tn); each escrow adds its payer's stake credential, as the demo escrows do at [`addr_test1zpeuvd…se8gpgr`](https://preprod.cexplorer.io/address/addr_test1zpeuvd54tvdmahxqcqt3qzc5hyudg2tnz3hrclv80tqnygwekfs3uynqzznw2l530wja4uxhya938kk00uryrueqfq7se8gpgr) |
| Payment stream ID policy | [`73c636955b1bbedcc0c017100b14b938d42973146e3c7d877ac13221`](https://preprod.cexplorer.io/policy/73c636955b1bbedcc0c017100b14b938d42973146e3c7d877ac13221), the same script |
| Settings policy | [`671e1164b72862c783a6148627a69b703842951d25ce0097eb34e03c`](https://preprod.cexplorer.io/policy/671e1164b72862c783a6148627a69b703842951d25ce0097eb34e03c) |
| tUSDCx policy | [`ea240aaf43e2ee13cae5a2b343761451a33b4fa92c2676dd20b6d8b9`](https://preprod.cexplorer.io/policy/ea240aaf43e2ee13cae5a2b343761451a33b4fa92c2676dd20b6d8b9) |

`just demo` minted 1,000,000 tUSDCx to the deploy wallet and created four demo payment streams in [one transaction](https://preprod.cexplorer.io/tx/92a34ea211e9e77e50b0ed069a37206dce3493031b45eb568385c04817e4045b), each started in the past so a payout was due at once. `just payout-agent --once` then paid all four in [one payout](https://preprod.cexplorer.io/tx/6f5d7f710e938034ff5c6d2d7a81c167a66c831397e1559306eafe9705e2eeb6).

| Demo payment stream | ID | Terms | First payout |
|---|---|---|---|
| Per second | `a3e18c21…d15b9d` | 3,000 tUSDCx over 30 days | 600.40 tUSDCx |
| Every epoch | `22bb14fe…668741` | 6,000 tUSDCx over 6 epochs | 1,000 tUSDCx |
| Monthly | `edb17310…bde1fc` | 12,000 tUSDCx over 12 months | 1,000 tUSDCx |
| Paused then resumed | `6af3b128…5b0fca` | 3,000 tUSDCx over 30 days, [paused](https://preprod.cexplorer.io/tx/4b7b0c26c78004c0582cd1bb2dac9781c5cc3b051518d851c7c55bbb51a87bac) and [resumed](https://preprod.cexplorer.io/tx/76a55cc9ad7a6c249249c06b774f482a5948a9ae493f89f6f9b7c5d717128748) | 600 tUSDCx |

## Security

Not audited. [`SECURITY.md`](SECURITY.md) maps each threat to the rule and tests that cover it, lists the known limits and says how to report an issue.

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs an integration smoke test, and tears it down; `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

## Network

The active network is controlled by a single variable — `CARDANO_NETWORK` in `.env` (copy [`.env.example`](.env.example) to `.env`; it is gitignored) — which every component reads at runtime. This project targets **preprod**:

```bash
CARDANO_NETWORK=preprod
```
To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. Public networks are reached through [Koios](https://koios.rest); set `KOIOS_TOKEN` in `off-chain/.env` for higher rate limits.
