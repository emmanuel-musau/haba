import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readDeployment, type Target } from "./deploy.js";
import { connect, type Env, loadEnv } from "./node.js";
import { payout, PayoutError, type PayoutOptions, payoutReady } from "./payout.js";
import { openStreams, type ReadProvider } from "./reads.js";
import type { Chain } from "./tx.js";

const HOUR_MS = 3_600_000n;

export type AgentOptions = PayoutOptions & {
  /** The window each payout is spread over after it falls due (D26). */
  spreadMs?: bigint;
};

/** One pass of the payout agent: pays every open payment stream whose payout is ready (D9, D26). */
export async function payDue(chain: Chain & { provider: ReadProvider }, { spreadMs = HOUR_MS, ...options }: AgentOptions) {
  const now = BigInt(Date.now());
  const ready = (await openStreams(chain.provider, options)).filter((e) => payoutReady(e, now, spreadMs));
  return payout(chain, ready.map((e) => e.utxo), options);
}

/** The network `env` points at: the devnet when ../.env names an indexer, else Koios's preprod. */
export function targetOf(env: Env): Target {
  if (env.provider.kind === "yaci") return "devnet";
  if (env.network === "preprod") return "preprod";
  throw new Error(`The payout agent runs on the devnet or preprod, not ${env.network}`);
}

/** `e`'s message with its cause's. */
export const describe = (e: unknown) =>
  e instanceof Error ? `${e.message}${e.cause instanceof Error ? `: ${e.cause.message}` : ""}` : e;

/** Prints `line` after the time. */
export const log = (...line: unknown[]) => console.log(new Date().toISOString(), ...line);

async function main(args: string[]) {
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const network = targetOf(loaded.env);
  const intervalMs = Number(process.env.PAYOUT_AGENT_INTERVAL || 60) * 1000;
  if (!(intervalMs > 0)) throw new Error("PAYOUT_AGENT_INTERVAL is a number of seconds");

  for (;;) {
    try {
      const deployment = readDeployment(network);
      if (!deployment) throw new Error(`No ${network} deployment: run \`just deploy ${network}\` first`);
      const chain = await connect(loaded.env);
      log(`Payout agent on ${network} as ${await chain.wallet.getChangeAddress()}`);
      const versions = deployment.paymentStreams.filter((v) => v.reference);
      const { txHashes, ids } = await payDue(chain, { versions });
      for (const hash of txHashes) log(`paid ${hash}`);
      log(`${ids.length} payment streams paid`);
    } catch (e) {
      if (e instanceof PayoutError) for (const hash of e.txHashes) log(`paid ${hash}`);
      log(describe(e));
      if (args.includes("--once")) process.exit(1);
    }
    if (args.includes("--once")) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
