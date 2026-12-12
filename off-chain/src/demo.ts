import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deserializeAddress, MeshWallet } from "@meshsdk/core";

import { describe, log, targetOf } from "./agent.js";
import { pause, resume } from "./control.js";
import { createStreams, type StreamRow } from "./create.js";
import { constant, epochSchedule } from "./earned.js";
import { deploymentPath, readDeployment, readHistory, record, write } from "./deploy.js";
import { connect, loadEnv } from "./node.js";
import { stream } from "./reads.js";
import { validityBounds } from "./tx.js";
import { mintTusdcx, TUSDCX_DECIMALS, TUSDCX_NAME, tusdcxPolicy } from "./tusdcx.js";

const DAY = 86_400_000n;
const tusdcx = (whole: bigint) => whole * 10n ** BigInt(TUSDCX_DECIMALS);
const MINT = tusdcx(1_000_000n);
const VALID_FOR_MS = 180_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Mints tUSDCx and creates the demo payment streams on the network ../.env points at, skipping each step its history records. */
async function main() {
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const env = loaded.env;
  const network = targetOf(env);
  const file = deploymentPath(network);
  const d = readDeployment(network);
  if (!d?.settings || d.current === undefined) throw new Error(`No ${network} deployment: run \`just deploy ${network}\` first`);
  const version = d.paymentStreams.find((v) => v.version === d.current)!;
  const versions = d.paymentStreams.filter((v) => v.reference);
  const done = (event: string) => readHistory(file).find((e) => e.event === event);

  const chain = await connect(env);
  const owner = await chain.wallet.getChangeAddress();
  log(`Demo on ${network} as ${owner}`);

  if (!d.tusdcx) {
    const { txHash } = await mintTusdcx(chain, owner, MINT);
    const { policyId } = tusdcxPolicy(deserializeAddress(owner).pubKeyHash);
    d.tusdcx = { policyId, tokenName: TUSDCX_NAME };
    write(file, d);
    record(file, "tusdcx-minted", { tx: txHash, policyId, amount: MINT.toString(), to: owner });
    log(`tUSDCx minted: ${txHash}`);
  }

  let created = done("demo-created") as { ids: string[] } | undefined;
  if (!created) {
    const payees = await Promise.all(
      [1, 2, 3, 4].map(async (accountIndex) => {
        const w = new MeshWallet({ networkId: env.networkId, key: { type: "mnemonic", words: env.mnemonic }, accountIndex });
        await w.init();
        return w.getChangeAddress();
      }),
    );
    const now = BigInt(Date.now());
    const interval = constant("min_payout_interval_ms");
    const { payPeriod: epoch } = epochSchedule(chain.network, now, 1n);
    const back = 2n * (epoch > interval ? epoch : interval);
    const ago = (ms: bigint) => now - ms;
    const rows: (StreamRow & { label: string })[] = [
      { label: "Haba demo: per second", payee: payees[0]!, total: tusdcx(3_000n), payPeriod: 1000n, start: ago(6n * DAY), end: ago(6n * DAY) + 30n * DAY },
      { label: "Haba demo: every epoch", payee: payees[1]!, total: tusdcx(6_000n), ...epochSchedule(chain.network, ago(back), 6n) },
      { label: "Haba demo: monthly", payee: payees[2]!, total: tusdcx(12_000n), payPeriod: 30n * DAY, start: ago(31n * DAY), end: ago(31n * DAY) + 360n * DAY },
      { label: "Haba demo: paused then resumed", payee: payees[3]!, total: tusdcx(3_000n), payPeriod: DAY, start: ago(6n * DAY), end: ago(6n * DAY) + 30n * DAY },
    ];
    const { txHash, ids } = await createStreams(chain, rows, {
      asset: { policy: d.tusdcx.policyId, name: d.tusdcx.tokenName },
      settings: d.settings,
      version,
    });
    const streams = rows.map(({ label, payee, start, end, payPeriod }, i) => ({
      id: ids[i]!,
      label,
      payee,
      start: start.toString(),
      end: end.toString(),
      payPeriod: payPeriod!.toString(),
    }));
    record(file, "demo-created", { tx: txHash, ids, streams });
    created = { ids };
    log(`Demo payment streams created: ${txHash}`);
  }

  const pausedId = created.ids[3]!;
  /** The open escrow of `pausedId` once the indexer shows `ready` true of it. */
  const escrow = async (ready: (pausedAt: bigint | null) => boolean) => {
    for (let i = 0; i < 60; i++) {
      const e = await stream(chain.provider, pausedId, { versions });
      if (e && ready(e.datum.pausedAt)) return e;
      await sleep(5000);
    }
    throw new Error(`Payment stream ${pausedId} did not reach the expected state`);
  };

  if (!done("demo-paused")) {
    const tx = await pause(chain, (await escrow((p) => p === null)).utxo, { versions, validForMs: VALID_FOR_MS });
    record(file, "demo-paused", { tx, id: pausedId });
    log(`Demo payment stream paused: ${tx}`);
  }
  if (!done("demo-resumed")) {
    const paused = await escrow((p) => p !== null);
    while ((await validityBounds(chain)).lower < paused.datum.pausedAt!) await sleep(10_000);
    const tx = await resume(chain, paused.utxo, { versions, validForMs: VALID_FOR_MS });
    record(file, "demo-resumed", { tx, id: pausedId });
    log(`Demo payment stream resumed: ${tx}`);
  }
  log("Demo ready: run `just payout-agent --once` to pay what is due");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(describe(e));
    process.exit(1);
  });
}
