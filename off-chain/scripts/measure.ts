// Measures the payment stream script on the devnet INDEXER_URL points at and prints the numbers as JSON.
import {
  BuiltTx,
  minCoin,
  minFee,
  mint,
  NativeScript,
  networkConfig,
  OfflineEvaluator,
  OutputPart,
  Protocol,
  resolveNativeScriptHash,
  toMeshUtxo,
  TxBuilder,
  TxPart,
  UTxO,
} from "@meshsdk/core";

import { cancel, clockIn, clockOut, pause, resume, topUp } from "../src/control.js";
import { createStreams, type StreamRow } from "../src/create.js";
import { decodePaymentStreamDatum } from "../src/datum.js";
import { deployedPayer, devnetReady, freshAddress, fundedChain } from "../src/devnet.fixture.js";
import { constant } from "../src/earned.js";
import { escrowOutput, payeeOutput } from "../src/escrow.js";
import { createProvider, topupOnDevnet } from "../src/node.js";
import { payout } from "../src/payout.js";
import { type Chain, send } from "../src/tx.js";
import { MAX_QUANTITY, UTXO_COST_CEILING, WIDEST_ID, WIDEST_NAME, widestDatum } from "../src/widest.fixture.js";

if (!devnetReady) throw new Error("No devnet: start one with `just -f devnet/Justfile dev` and build the blueprint");

class DryRun extends Error {}
const captured: { label: string; tx: BuiltTx; dry: boolean }[] = [];
let label = "deploy";
let dry = false;
const submit = BuiltTx.prototype.submit;
BuiltTx.prototype.submit = function (this: BuiltTx, options?: Parameters<BuiltTx["submit"]>[0]) {
  captured.push({ label, tx: this, dry });
  return dry ? Promise.reject(new DryRun()) : submit.call(this, options);
};
const step = <T>(name: string, run: () => Promise<T>) => ((label = name), run());
const isDry = (e: any): boolean => e instanceof DryRun || e?.cause instanceof DryRun;
const failure = (e: any) => ({ code: e?.cause?.code ?? e?.code, message: String(e?.cause?.message ?? e?.message ?? e).slice(0, 600) });

/** Builds `run` without submitting: null when it fits in a transaction, else why it does not. */
async function probe(name: string, run: () => Promise<unknown>) {
  dry = true;
  try {
    await step(name, run);
    return { code: "SUBMITTED", message: "a dry run was submitted" };
  } catch (e) {
    return isDry(e) ? null : failure(e);
  } finally {
    dry = false;
  }
}

const day = 86_400_000n;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitUntil = (t: bigint) => wait(Math.max(0, Number(t) - Date.now() + 2000));
const label64 = "x".repeat(64);
const withCoin = (part: TxPart, coin: bigint) => {
  const o = part as OutputPart;
  return { ...o, output: { ...o.output, amount: { ...o.output.amount, coin: coin.toString() } } } as TxPart;
};

const { chain, settings, version, payer, pubKeyHash } = await deployedPayer();
const { provider, network, wallet } = chain;
const devnetParams = (await provider.fetchProtocolParameters()) as Protocol;

label = "fund";
for (let i = 0; i < 5; i++) await topupOnDevnet(provider, payer, "1000");
await wait(11_000);

const policyA: NativeScript = { type: "sig", keyHash: pubKeyHash };
const policyB: NativeScript = { type: "all", scripts: [policyA] };
const [A, B] = [resolveNativeScriptHash(policyA), resolveNativeScriptHash(policyB)];
await step("mint", () =>
  send(chain, [
    mint.native({ script: policyA, assets: { [WIDEST_NAME]: MAX_QUANTITY } }),
    mint.native({ script: policyB, assets: { [WIDEST_NAME]: MAX_QUANTITY, [WIDEST_ID]: 1n } }),
  ]),
);
const streamed = { policy: B, name: WIDEST_NAME };

async function onNode(name: string, part: TxPart) {
  const need = minCoin(part as OutputPart, devnetParams);
  const atNeed = await step(`min-utxo ${name}`, () => send(chain, [withCoin(part, need)])).then(
    () => "accepted",
    (e) => failure(e),
  );
  const builder = new TxBuilder({ network, provider, params: { ...devnetParams, coinsPerUtxoSize: devnetParams.coinsPerUtxoSize - 1 } });
  const below = await builder
    .build([withCoin(part, need - 1n)], { payer: wallet })
    .then((b) => b.sign())
    .then((b) => b.submit())
    .then(
      () => "accepted",
      (e) => failure(e),
    );
  return { need, atNeed, below, atCeiling: minCoin(part as OutputPart, { coinsPerUtxoSize: UTXO_COST_CEILING }) };
}
const widest = widestDatum(await freshAddress(), payer, A);
const minUtxo = {
  escrow: await onNode("escrow", escrowOutput(payer, B, WIDEST_ID, widest, 1n)),
  payee: await onNode("payee", payeeOutput(widest, WIDEST_ID, widest.asset.total - widest.paid).outputs[0]!),
};

const payeeChain = await fundedChain("50");
const payee = await payeeChain.wallet.getChangeAddress();
const guardian = { type: "script" as const, hash: "22".repeat(28) };
const opts = { versions: [version], validForMs: 240_000 };
const createOpts = { asset: streamed, settings, version };
const total = 2n ** 40n;
const idsOf = async (txHash: string, ids: string[]) => {
  const outputs = await provider.fetchUTxOs(txHash);
  return ids.map((id) => outputs.find((u) => u.output.amount.some((a) => a.unit === version.scriptHash + id))!);
};
const live = async (u: UTxO) => (await provider.fetchAddressUTxOs(u.output.address, u.output.amount.find((a) => a.unit.startsWith(version.scriptHash))!.unit))[0]!;
const datumOf = (u: UTxO) => decodePaymentStreamDatum(u.output.plutusData!, 0);

let now = BigInt(Date.now());
const clockedRow = (): StreamRow => ({ payee, guardian, total, start: now - day, end: now + 27n * day, workMs: 40n * 3_600_000n, label: label64 });
const dueRow = (): StreamRow => ({ payee, guardian, total, start: now - 6n * day, end: now + 24n * day, payPeriod: 1000n, label: label64 });
const endedRow = (): StreamRow => ({ payee, guardian, total, start: now - 31n * day, end: now - day, payPeriod: 1000n, label: label64 });

const one = await step("create 1 clocked", () => createStreams(chain, [clockedRow()], createOpts));
const three = await step("create 3", () =>
  createStreams(chain, [{ ...dueRow(), guardian: undefined }, dueRow(), endedRow()], createOpts),
);
const [clocked] = await idsOf(one.txHash, one.ids);
const [controlled, due, ended] = await idsOf(three.txHash, three.ids);

await step("pause", () => pause(chain, controlled!, { ...opts, validForMs: 20_000 }));
await waitUntil(datumOf(await live(controlled!)).pausedAt!);
await step("resume", async () => resume(chain, await live(controlled!), opts));
await step("top up", async () => topUp(chain, await live(controlled!), { add: 2n ** 20n }, opts));
await step("cancel", async () => cancel(chain, await live(controlled!), opts));
await step("clock in", () => clockIn(payeeChain, clocked!, { ...opts, validForMs: 10_000 }));
const clockedIn = datumOf(await live(clocked!));
await waitUntil((clockedIn.kind as { clockedInAt: bigint }).clockedInAt + 5000n);
await step("clock out", async () => clockOut(payeeChain, await live(clocked!), { ...opts, validForMs: 10_000 }));
await step("payout 1 continuing", () => payout(chain, [due!], opts));
await step("payout 1 last", () => payout(chain, [ended!], opts));

now = BigInt(Date.now());
let createMax = 0;
let createLimit: ReturnType<typeof failure> | null = null;
for (let n = 1; n <= 120 && !createLimit; n++) {
  createLimit = await probe(`create probe ${n}`, () => createStreams(chain, Array.from({ length: n }, clockedRow), createOpts));
  if (!createLimit) createMax = n;
}
await step(`create ${createMax}`, () => createStreams(chain, Array.from({ length: createMax }, clockedRow), createOpts));

async function escrows(row: () => StreamRow, count: number) {
  const made: UTxO[] = [];
  while (made.length < count) {
    const n = Math.min(createMax, count - made.length);
    const { txHash, ids } = await step("fund payout probe", () => createStreams(chain, Array.from({ length: n }, row), createOpts));
    made.push(...(await idsOf(txHash, ids)));
  }
  return made;
}

async function payoutLimit(kind: string, pool: UTxO[]) {
  let max = 0;
  let limit: ReturnType<typeof failure> | null = null;
  for (let n = 1; n <= pool.length && !limit; n++) {
    limit = await probe(`payout probe ${kind} ${n}`, () => payout(chain, pool.slice(0, n), { ...opts, maxPerTx: n }));
    if (!limit) max = n;
  }
  await step(`payout ${kind} ${max}`, () => payout(chain, pool.slice(0, max), { ...opts, maxPerTx: max }));
  return { max, limit: limit ?? { code: "POOL", message: `all ${pool.length} fit` } };
}
now = BigInt(Date.now());
const continuing = await payoutLimit("continuing", await escrows(dueRow, 40));
now = BigInt(Date.now());
const last = await payoutLimit("last", await escrows(endedRow, 40));

const koios = { preprod: createProvider({ kind: "koios", network: "preprod" }), mainnet: createProvider({ kind: "koios", network: "mainnet" }) };
const models = {
  devnet: await provider.fetchCostModels(),
  preprod: await koios.preprod.fetchCostModels(),
  mainnet: await koios.mainnet.fetchCostModels(),
};
const params = { devnet: devnetParams, preprod: await koios.preprod.fetchProtocolParameters(), mainnet: await koios.mainnet.fetchProtocolParameters() };
const { slotConfig } = networkConfig(network);
const evaluators = Object.fromEntries(
  Object.entries(models).map(([name, m]) => [name, new OfflineEvaluator(provider, undefined, slotConfig, [[], [], m[2]!])]),
) as Record<keyof typeof models, InstanceType<typeof OfflineEvaluator>>;

async function report({ label, tx, dry }: (typeof captured)[number]) {
  const inputs = [...tx.inputs, ...tx.referenceInputs];
  const units: Record<string, { tag: string; index: number; mem: bigint; steps: bigint }[]> = {
    stated: tx.redeemers.map((r) => ({ tag: r.tag.toUpperCase(), index: r.index, ...r.exUnits })),
  };
  const fees: Record<string, bigint> = { stated: tx.fee };
  for (const name of Object.keys(evaluators) as (keyof typeof models)[]) {
    if (tx.redeemers.length === 0) {
      fees[name] = minFee(tx.prototype, { params: params[name], vkeyWitnesses: tx.signers.keyHashes.length, inputs });
      continue;
    }
    const answer = await evaluators[name].evaluateTx(tx.signedTx ?? tx.tx, inputs.map((u) => toMeshUtxo(u)));
    units[name] = answer.map((a: any) => ({ tag: String(a.tag).toUpperCase(), index: a.index, mem: BigInt(a.budget.mem), steps: BigInt(a.budget.steps) }));
    const prototype = structuredClone(tx.prototype);
    for (const r of prototype.witness_set.redeemers ?? []) {
      const u = units[name].find((x) => x.tag === r.tag.type.toUpperCase() && x.index === Number(r.index))!;
      r.ex_units = { mem: u.mem.toString(), steps: u.steps.toString() } as typeof r.ex_units;
    }
    fees[name] = minFee(prototype, { params: params[name], vkeyWitnesses: tx.signers.keyHashes.length, inputs });
  }
  return { label, dry, size: (tx.signedTx ?? tx.tx).length / 2, inputs: tx.inputs.length, outputs: tx.outputs.length, fees, units };
}

const reference = (await provider.fetchUTxOs(version.reference!.txHash, version.reference!.outputIndex))[0]!;
const txs = [];
for (const c of captured) txs.push(await report(c));
const cost = (p: Protocol) => ({
  coinsPerUtxoSize: p.coinsPerUtxoSize,
  minFeeA: p.minFeeA,
  minFeeB: p.minFeeB,
  priceMem: p.priceMem,
  priceStep: p.priceStep,
  maxTxSize: p.maxTxSize,
  maxTxExMem: p.maxTxExMem,
  maxTxExSteps: p.maxTxExSteps,
  minFeeRefScriptCostPerByte: p.minFeeRefScriptCostPerByte,
});
const v3Differences = models.mainnet[2]!.flatMap((v, i) => (models.devnet[2]![i] !== undefined && models.devnet[2]![i] !== v ? [[i, models.devnet[2]![i], v]] : []));

console.log(
  JSON.stringify(
    {
      constants: { min_reserve: constant("min_reserve"), max_output_lovelace: constant("max_output_lovelace"), agent_fee_lovelace: constant("agent_fee_lovelace") },
      params: { devnet: cost(params.devnet), preprod: cost(params.preprod as Protocol), mainnet: cost(params.mainnet as Protocol) },
      v3: { devnetLength: models.devnet[2]!.length, mainnetLength: models.mainnet[2]!.length, differences: v3Differences },
      script: { hash: version.scriptHash, referenceScriptBytes: (reference.output.scriptRef ?? "").length / 2 },
      minUtxo,
      limits: { create: { max: createMax, limit: createLimit }, payoutContinuing: continuing, payoutLast: last },
      txs,
    },
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  ),
);
process.exit(0);
