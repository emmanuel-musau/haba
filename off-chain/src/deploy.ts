import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  applyParts,
  closeParts,
  launchParts,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  settingsScript,
} from "@contracts-library/meshjs";
import {
  applyParamsToScript,
  BuiltTx,
  certificate,
  Data,
  deserializeAddress,
  deserializeDatum,
  mConStr0,
  NativeScript,
  networkConfig,
  output,
  resolveScriptHash,
  slotToBeginUnixTime,
  spend,
  TxBuilder,
  unixTimeToEnclosingSlot,
  UTxO,
} from "@meshsdk/core";

import { findValidator, LANGUAGE_VERSION } from "./blueprint.js";
import { bundledBlueprint, bundledConstants } from "./blueprint.generated.js";
import { settingsUtxo as settingsUtxoOf } from "./create.js";
import { feeConfigFromData, feeConfigToData } from "./datum.js";
import { connect, Env, loadEnv, topupOnDevnet } from "./node.js";

const NETWORKS = ["devnet", "preprod"] as const;
export type Target = (typeof NETWORKS)[number];

const FEE_BPS = 50n;
/** Covers the settings output's minimum ADA while a fee change is pending, which the launch default does not. */
const SETTINGS_LOVELACE = 2_500_000n;
/** D24: a settings change applies no sooner than this after it is proposed. */
const APPLY_DELAY_MS: Record<Target, number> = { devnet: 60_000, preprod: 86_400_000 };
/** Holds the payment stream reference scripts; only the deployer's key can spend them, to reclaim their ADA. */
export const referenceHolder = (owner: string): NativeScript => ({ type: "sig", keyHash: owner });

type Ref = { txHash: string; outputIndex: number };
type Fee = { feeBps: string; treasury: string };

/** The source a payment stream script version was built from. */
export type Build = { commit: string | null; dirty: boolean; compiler: string };

/** One published payment stream script. Payment streams created under it keep using it until they close. */
export type PaymentStreamVersion = {
  version: number;
  scriptHash: string;
  rewardAddress: string;
  build: Build;
  reference?: Ref & { address: string };
  registered?: true;
};

/** The record format written now; older records are upgraded when read. */
const FORMAT = 2;

/** The live deployment of a network, kept in deployments/<network>.json. */
export type Deployment = {
  format: typeof FORMAT;
  network: Target;
  settings?: {
    policyId: string;
    tokenName: string;
    address: string;
    seed: Ref;
    owner: string;
    applyDelayMs: number;
    /** The settings datum as last read from the chain. */
    fee: { current: Fee; next: Fee | null; nextApply: number | null };
  };
  paymentStreams: PaymentStreamVersion[];
  /** The version new payment streams are created under. */
  current?: number;
  /** The test stablecoin minted by the deployer's key (D18). */
  tusdcx?: { policyId: string; tokenName: string };
};

const deploymentsDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "deployments");
export const deploymentPath = (network: Target) => resolve(deploymentsDir, `${network}.json`);
/** The append-only record of every change to the deployment kept in `file`. */
export const historyPath = (file: string) => file.replace(/\.json$/, ".history.jsonl");

/** The deployment recorded in `file`, or null when there is none. */
export function readDeployment(network: Target, file = deploymentPath(network)): Deployment | null {
  if (!existsSync(file)) return null;
  const d = JSON.parse(readFileSync(file, "utf8"));
  if (d.format !== 1) return d;
  const { streams, ...rest } = d;
  const upgraded: Deployment = { ...rest, format: FORMAT, paymentStreams: streams };
  write(file, upgraded);
  record(file, "format-upgraded", { from: 1, to: FORMAT });
  return upgraded;
}

/** The events recorded for the deployment kept in `file`, oldest first. */
export function readHistory(file: string): { at: string; event: string; [key: string]: unknown }[] {
  const path = historyPath(file);
  return existsSync(path)
    ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
}

/** Saves `d` as the deployment kept in `file`. */
export function write(file: string, d: Deployment) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
}

/** Appends `event` to the history of the deployment kept in `file`. */
export function record(file: string, event: string, details: Record<string, unknown>) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(historyPath(file), JSON.stringify({ at: new Date().toISOString(), event, ...details }) + "\n");
}

/** The git commit of the working tree, and whether its on-chain sources differ from it. */
function currentBuild(): Build {
  const compiler = String((bundledBlueprint?.preamble as any)?.compiler?.version ?? "unknown");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: deploymentsDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return { commit: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain", "--", "../on-chain") !== "", compiler };
  } catch {
    return { commit: null, dirty: false, compiler };
  }
}

/** The payment stream validator with the settings policy and token name applied. */
export function paymentStreamScript(settingsPolicyId: string, settingsTokenName: string) {
  if (bundledBlueprint === null) throw new Error("No blueprint bundled: run the on-chain build first");
  const code = applyParamsToScript(findValidator(bundledBlueprint, "payment_stream.mint"), [
    settingsPolicyId,
    settingsTokenName,
  ]);
  return { code, version: LANGUAGE_VERSION };
}

/** The settings script of a deployment seeded by `seed`, governed by `owner`'s key. */
const settingsFor = (seed: Ref, owner: string, applyDelay: number) =>
  settingsScript({
    seedUtxo: seed,
    proposeAuth: { kind: "key", hash: owner },
    applyAuth: { kind: "key", hash: owner },
    applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  });

const jsonToMeshData = (json: any): Data =>
  json.fields !== undefined
    ? { alternative: Number(json.constructor), fields: json.fields.map(jsonToMeshData) }
    : json.int !== undefined
      ? BigInt(json.int)
      : json.list !== undefined
        ? json.list.map(jsonToMeshData)
        : json.bytes;

const some = (json: any) => (Number(json.constructor) === 0 ? json.fields[0] : null);

/** The settings datum on `utxo`, both as the library's datum and as fee values. */
function readSettings(utxo: UTxO, networkId: number) {
  const [current, next, nextApply] = deserializeDatum<any>(utxo.output.plutusData!).fields;
  const fee = (json: any): Fee => {
    const f = feeConfigFromData(json, networkId);
    return { feeBps: f.feeBps.toString(), treasury: f.treasury };
  };
  const pending = some(next);
  const applyAt = some(nextApply);
  return {
    datum: {
      current: jsonToMeshData(current),
      next: pending === null ? null : jsonToMeshData(pending),
      nextApply: applyAt === null ? null : Number(applyAt.int),
    },
    fee: {
      current: fee(current),
      next: pending === null ? null : fee(pending),
      nextApply: applyAt === null ? null : Number(applyAt.int),
    },
  };
}

/** The chain connection for `network`, refusing an environment that points at another chain. */
async function open(env: Env, network: Target) {
  const kind = network === "devnet" ? "yaci" : "koios";
  if (env.provider.kind !== kind || (kind === "koios" && env.network !== network)) {
    throw new Error(
      network === "devnet"
        ? "No devnet in ../.env: start one with `just -f devnet/Justfile dev`"
        : "Deploying to preprod needs INDEXER_URL blank and CARDANO_NETWORK=preprod",
    );
  }
  const { provider, wallet, network: buildNetwork } = await connect(env);
  const builder = new TxBuilder({ network: buildNetwork, provider });
  const clock = networkConfig(buildNetwork).slotConfig;

  /** Builds and signs, runs `onBuilt` (which saves what must survive a failed submit), then submits and waits. */
  const send = async (
    label: string,
    parts: Parameters<TxBuilder["build"]>[0],
    onBuilt: (built: BuiltTx) => void = () => {},
  ) => {
    const built = await builder.build(parts, { payer: wallet });
    await built.sign();
    onBuilt(built);
    await built.submit();
    await built.awaitInclusion();
    console.log(`${label}: ${built.txHash}`);
    return built;
  };
  const settingsUtxo = (s: NonNullable<Deployment["settings"]>) => settingsUtxoOf(provider, s);
  /** The output `ref` if it is still unspent: `fetchUTxOs` by hash also returns spent outputs. */
  const unspent = async (ref: Ref & { address: string }) =>
    (await provider.fetchAddressUTxOs(ref.address)).find(
      (u) => u.input.txHash === ref.txHash && u.input.outputIndex === ref.outputIndex,
    );
  /** Whether the stake credential of `rewardAddress` is registered on chain now. */
  const registered = (rewardAddress: string) =>
    provider.fetchAccountInfo(rewardAddress).then((a) => a.active, () => false);
  /** The first slot start at or after `ms`, so a lower bound never falls before it. */
  const slotStartFrom = (ms: number) => slotToBeginUnixTime(unixTimeToEnclosingSlot(ms - 1, clock) + 1, clock);

  return { provider, wallet, builder, send, settingsUtxo, unspent, registered, slotStartFrom };
}

type Options = { file?: string };

/**
 * Bring `network` to a full deployment of the current build, recorded in `file`. A build whose
 * payment stream script is new is published as the next version; earlier versions stay registered so
 * their payment streams keep paying out. Each step is saved before its transaction is sent, a recorded
 * step that is not on chain is sent again, and every change is appended to the history.
 */
export async function deploy(
  env: Env,
  network: Target,
  { file = deploymentPath(network) }: Options = {},
): Promise<{ deployment: Deployment; changed: boolean }> {
  const { provider, wallet, builder, send, settingsUtxo, unspent, registered } = await open(env, network);
  let d: Deployment = readDeployment(network, file) ?? { format: FORMAT, network, paymentStreams: [] };
  const save = () => write(file, d);
  const address = await wallet.getChangeAddress();
  let changed = false;

  const fundOnDevnet = async () => {
    if ((await provider.fetchAddressUTxOs(address)).length > 0) return;
    if (!(await topupOnDevnet(provider, address, "10"))) return;
    await topupOnDevnet(provider, address, "1000");
    for (let i = 0; (await provider.fetchAddressUTxOs(address)).length < 2; i++) {
      if (i === 30) throw new Error("The devnet faucet funds did not arrive");
      await new Promise((r) => setTimeout(r, 1000));
    }
  };
  const seedUnspent = async (seed: Ref) =>
    (await provider.fetchAddressUTxOs(address)).some(
      (u) => u.input.txHash === seed.txHash && u.input.outputIndex === seed.outputIndex,
    );

  if (d.format !== FORMAT || (d.settings && !(await settingsUtxo(d.settings)) && !(await seedUnspent(d.settings.seed)))) {
    if (network !== "devnet") throw new Error(`The settings in ${file} are not on chain and their seed is spent`);
    record(file, "reset", { reason: "the recorded deployment is not on this chain", snapshot: d });
    d = { format: FORMAT, network, paymentStreams: [] };
    changed = true;
  }

  let settingsNow = d.settings && (await settingsUtxo(d.settings));
  if (!settingsNow) {
    await fundOnDevnet();
    const recorded = d.settings?.seed;
    const seed = (await provider.fetchAddressUTxOs(address)).find((u) =>
      recorded ? u.input.txHash === recorded.txHash && u.input.outputIndex === recorded.outputIndex : true,
    );
    if (seed === undefined) throw new Error("The deploy wallet has no UTxOs");
    const owner = d.settings?.owner ?? deserializeAddress(address).pubKeyHash;
    const fee: Fee = d.settings?.fee.current ?? { feeBps: FEE_BPS.toString(), treasury: env.treasury ?? address };
    const applyDelayMs = d.settings?.applyDelayMs ?? APPLY_DELAY_MS[network];
    const script = settingsFor(seed.input, owner, applyDelayMs);
    const built = await send(
      "Settings launched",
      launchParts({
        script,
        seedUtxo: seed,
        datum: {
          current: jsonToMeshData(feeConfigToData({ feeBps: BigInt(fee.feeBps), treasury: fee.treasury })),
          next: null,
          nextApply: null,
        },
        applyAuth: { kind: "key", hash: owner },
        networkId: env.networkId,
        minUtxoLovelace: SETTINGS_LOVELACE,
      }),
      (built) => {
        d.settings = {
          policyId: resolveScriptHash(script.code, script.version),
          tokenName: SETTINGS_TOKEN_NAME,
          address: built.outputs.find((o) => o.label === "settings")!.address,
          seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex },
          owner,
          applyDelayMs,
          fee: { current: fee, next: null, nextApply: null },
        };
        save();
      },
    );
    changed = true;
    record(file, "settings-launched", { tx: built.txHash, policyId: d.settings!.policyId, owner, applyDelayMs, fee });
    settingsNow = await settingsUtxo(d.settings!);
  }
  const settings = d.settings!;

  const onChainFee = readSettings(settingsNow!, env.networkId).fee;
  if (env.treasury && env.treasury !== onChainFee.current.treasury) {
    console.warn(`TREASURY_ADDRESS only applies at launch; change the live treasury with \`propose --treasury\`.`);
  }
  if (JSON.stringify(onChainFee) !== JSON.stringify(settings.fee)) {
    settings.fee = onChainFee;
    save();
    changed = true;
  }

  const script = paymentStreamScript(settings.policyId, settings.tokenName);
  const scriptHash = resolveScriptHash(script.code, script.version);
  let found = d.paymentStreams.find((s) => s.scriptHash === scriptHash);
  if (!found) {
    const build = currentBuild();
    if (network !== "devnet" && (build.commit === null || build.dirty)) {
      throw new Error(`Commit the on-chain changes before publishing a new payment stream script to ${network}`);
    }
    found = {
      version: (d.paymentStreams.at(-1)?.version ?? 0) + 1,
      scriptHash,
      rewardAddress: builder.rewardAddress(script),
      build,
    };
    d.paymentStreams.push(found);
    save();
    changed = true;
  }
  const paymentStream = found;
  if (d.current !== paymentStream.version) {
    if (paymentStream.registered) {
      record(file, "current-version", { from: d.current ?? null, to: paymentStream.version, scriptHash });
    }
    d.current = paymentStream.version;
    save();
    changed = true;
  }

  if (!(paymentStream.reference && (await unspent(paymentStream.reference)))) {
    await fundOnDevnet();
    const holder = builder.scriptAddress(referenceHolder(settings.owner));
    const built = await send(
      `Payment stream script v${paymentStream.version} published`,
      [output({ address: holder, value: {}, scriptRef: script, label: "reference" })],
      (built) => {
        const out = built.outputs.find((o) => o.label === "reference")!;
        paymentStream.reference = { txHash: built.txHash, outputIndex: out.outputIndex, address: holder };
        save();
      },
    );
    changed = true;
    record(file, "payment-stream-published", {
      tx: built.txHash,
      version: paymentStream.version,
      scriptHash,
      build: paymentStream.build,
    });
  }

  if (!(await registered(paymentStream.rewardAddress))) {
    await fundOnDevnet();
    const reference = await unspent(paymentStream.reference!);
    const built = await send(`Stake credential v${paymentStream.version} registered`, [
      certificate.stakeRegistration({
        stake: paymentStream.rewardAddress,
        witness: { plutus: { reference: reference! }, redeemer: { data: mConStr0([]) } },
      }),
    ]);
    changed = true;
    record(file, "stake-registered", { tx: built.txHash, version: paymentStream.version });
  }
  if (!paymentStream.registered) {
    paymentStream.registered = true;
    save();
  }

  return { deployment: d, changed };
}

/** The deployment in `file` with its settings on chain, or an error when either is missing. */
async function live(env: Env, network: Target, file: string) {
  const chain = await open(env, network);
  const d = readDeployment(network, file);
  if (d?.format !== FORMAT || !d.settings) throw new Error(`No deployment in ${file}: run \`just deploy ${network}\``);
  const utxo = await chain.settingsUtxo(d.settings);
  if (!utxo) throw new Error(`The settings in ${file} are not on chain: run \`just deploy ${network}\``);
  return { ...chain, d, settings: d.settings, utxo, ...readSettings(utxo, env.networkId) };
}

/** Records the settings datum now on chain in `file`, and the event that changed it in the history. */
async function recordFee(env: Env, network: Target, file: string, event: string, tx: string) {
  const { d, settings, fee } = await live(env, network, file);
  settings.fee = fee;
  write(file, d);
  record(file, event, { tx, ...fee });
}

/**
 * Propose a new fee or treasury. It can be applied once the settings' apply delay has passed,
 * and never changes the fee of a payment stream already created.
 */
export async function proposeFee(
  env: Env,
  network: Target,
  change: { feeBps?: bigint; treasury?: string },
  { file = deploymentPath(network) }: Options = {},
) {
  const { settings, utxo, datum, fee, send } = await live(env, network, file);
  const next = {
    feeBps: change.feeBps ?? BigInt(fee.current.feeBps),
    treasury: change.treasury ?? fee.current.treasury,
  };
  const maxFeeBps = BigInt(bundledConstants?.max_fee_bps ?? 0);
  if (next.feeBps < 0n || next.feeBps > maxFeeBps) {
    throw new Error(`The fee must be between 0 and ${maxFeeBps} bps: the payment stream policy refuses any other`);
  }
  const built = await send(
    "Fee change proposed",
    proposeParts({
      script: settingsFor(settings.seed, settings.owner, settings.applyDelayMs),
      settingsUtxo: utxo,
      datum,
      newValue: jsonToMeshData(feeConfigToData(next)),
      validFrom: Date.now() - 1000,
      proposeAuth: { kind: "key", hash: settings.owner },
      applyDelay: settings.applyDelayMs,
    }),
  );
  await recordFee(env, network, file, "fee-proposed", built.txHash);
  return built.txHash;
}

/** Apply the pending fee change once its apply time has passed. */
export async function applyFee(env: Env, network: Target, { file = deploymentPath(network) }: Options = {}) {
  const { settings, utxo, datum, send, slotStartFrom } = await live(env, network, file);
  if (datum.nextApply === null) throw new Error("No fee change is pending");
  const validFrom = slotStartFrom(Math.max(datum.nextApply, Date.now() - 1000));
  if (validFrom > Date.now()) throw new Error(`The fee change applies from ${new Date(validFrom).toISOString()}`);
  const built = await send(
    "Fee change applied",
    applyParts({
      script: settingsFor(settings.seed, settings.owner, settings.applyDelayMs),
      settingsUtxo: utxo,
      datum,
      validFrom,
      applyAuth: { kind: "key", hash: settings.owner },
    }),
  );
  await recordFee(env, network, file, "fee-applied", built.txHash);
  return built.txHash;
}

/**
 * Close the settings and deregister every payment stream version's stake credential, then reclaim every
 * reference script's ADA, all signed by the deployer. The record moves into the history and
 * `file` is deleted. New payment streams can no longer be created, and payouts of payment streams still open
 * stop until the credentials are registered again.
 */
export async function retire(env: Env, network: Target, { file = deploymentPath(network) }: Options = {}) {
  const { send, settingsUtxo, unspent, registered } = await open(env, network);
  const d = readDeployment(network, file);
  if (d?.format !== FORMAT || !d.settings) throw new Error(`No deployment in ${file}`);
  const { settings } = d;
  const txs: string[] = [];

  const settingsNow = await settingsUtxo(settings);
  if (settingsNow) {
    const deregistrations = [];
    for (const v of d.paymentStreams) {
      if (!(await registered(v.rewardAddress))) continue;
      const reference = v.reference && (await unspent(v.reference));
      if (!reference) throw new Error(`The payment stream v${v.version} reference script is not on chain`);
      deregistrations.push(
        certificate.stakeDeregistration({
          stake: v.rewardAddress,
          witness: { plutus: { reference }, redeemer: { data: mConStr0([]) } },
        }),
      );
    }
    const built = await send("Settings closed and credentials deregistered", [
      ...closeParts({
        script: settingsFor(settings.seed, settings.owner, settings.applyDelayMs),
        settingsUtxo: settingsNow,
        applyAuth: { kind: "key", hash: settings.owner },
      }),
      ...deregistrations,
    ]);
    txs.push(built.txHash);
  }

  const references = [];
  for (const v of d.paymentStreams) {
    const reference = v.reference && (await unspent(v.reference));
    if (reference) references.push(spend.native({ utxo: reference, script: referenceHolder(settings.owner) }));
  }
  if (references.length > 0) txs.push((await send("Reference scripts reclaimed", references)).txHash);

  record(file, "retired", { txs, snapshot: d });
  rmSync(file);
  return txs;
}

/** What `file` records, next to what the chain holds now. */
export async function status(env: Env, network: Target, { file = deploymentPath(network) }: Options = {}) {
  const { settingsUtxo, unspent, registered } = await open(env, network);
  const d = readDeployment(network, file);
  const history = readHistory(file).map(({ at, event }) => `${at} ${event}`);
  if (d?.format !== FORMAT || !d.settings) return { recorded: d, history, chain: null };
  const utxo = await settingsUtxo(d.settings);
  const paymentStreams = [];
  for (const v of d.paymentStreams) {
    paymentStreams.push({
      version: v.version,
      current: v.version === d.current,
      scriptHash: v.scriptHash,
      reference: !!(v.reference && (await unspent(v.reference))),
      registered: await registered(v.rewardAddress),
    });
  }
  return { recorded: d, history, chain: { fee: utxo ? readSettings(utxo, env.networkId).fee : null, paymentStreams } };
}

const USAGE = "Usage: deploy <devnet|preprod> [status | propose [--fee-bps N] [--treasury ADDR] | apply | retire]";

async function main([target, command = "deploy", ...rest]: string[]) {
  if (!NETWORKS.includes(target as Target)) throw new Error(USAGE);
  const network = target as Target;
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const env = loaded.env;
  const flag = (name: string) => {
    const i = rest.indexOf(`--${name}`);
    return i === -1 ? undefined : rest[i + 1];
  };

  switch (command) {
    case "deploy": {
      const { changed } = await deploy(env, network);
      console.log(changed ? `Deployed to ${network}.` : `${network} is already deployed: nothing to do.`);
      break;
    }
    case "status":
      console.log(JSON.stringify(await status(env, network), null, 2));
      break;
    case "propose": {
      const feeBps = flag("fee-bps");
      const treasury = flag("treasury");
      if (feeBps === undefined && treasury === undefined) throw new Error(USAGE);
      await proposeFee(env, network, { feeBps: feeBps === undefined ? undefined : BigInt(feeBps), treasury });
      break;
    }
    case "apply":
      await applyFee(env, network);
      break;
    case "retire":
      if (network !== "devnet" && !rest.includes("--confirm")) {
        throw new Error(`Retiring ${network} stops every open payment stream's payouts: add --confirm`);
      }
      await retire(env, network);
      break;
    default:
      throw new Error(USAGE);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
