import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { config as loadDotenv } from "dotenv";
import { deserializeAddress, IFetcher, MeshWallet, TxBuilder, TxPart, UTxO, YaciProvider } from "@meshsdk/core";

import { hasBundledBlueprint } from "./blueprint.js";
import { deploy } from "./deploy.js";
import { constant } from "./earned.js";
import { type Escrow, readEscrow } from "./escrow.js";
import { connect, topupOnDevnet } from "./node.js";
import { type PayoutOptions, payoutParts } from "./payout.js";
import { type Chain, validityBounds } from "./tx.js";
import { mintTusdcx, TUSDCX_NAME, tusdcxPolicy } from "./tusdcx.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

export const devnetReady = indexerUrl !== "" && hasBundledBlueprint();

const words = (w: string | string[]) => (Array.isArray(w) ? w : w.split(" "));

/** The address of a new wallet. */
export async function freshAddress() {
  const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: words(MeshWallet.brew()) } });
  await wallet.init();
  return wallet.getChangeAddress();
}

const newEnv = () => ({
  network: "preprod" as const,
  networkId: 0 as const,
  provider: { kind: "yaci" as const, url: indexerUrl, adminUrl },
  mnemonic: words(MeshWallet.brew()),
});

/** A new wallet holding `ada` from the devnet faucet. */
export async function fundedChain(ada: string) {
  const chain = await connect(newEnv());
  const address = await chain.wallet.getChangeAddress();
  await topupOnDevnet(chain.provider, address, ada);
  for (let i = 0; (await chain.provider.fetchAddressUTxOs(address)).length === 0; i++) {
    if (i === 30) throw new Error("The devnet faucet funds did not arrive");
    await new Promise((r) => setTimeout(r, 1000));
  }
  return chain;
}

/** A new wallet with the protocol deployed by it and 100,000 tUSDCx of its own. */
export async function deployedPayer() {
  const env = { ...newEnv(), treasury: await freshAddress() };
  const { deployment } = await deploy(env, "devnet", { file: join(mkdtempSync(join(tmpdir(), "haba-")), "devnet.json") });
  const chain = await connect(env);
  const payer = await chain.wallet.getChangeAddress();
  const { pubKeyHash, stakeCredentialHash } = deserializeAddress(payer);
  const tusdcx = tusdcxPolicy(pubKeyHash);
  await mintTusdcx(chain, payer, 100_000_000_000n);
  const version = deployment.paymentStreams.find((v) => v.version === deployment.current)!;
  return {
    env,
    chain,
    settings: deployment.settings!,
    version,
    payer,
    pubKeyHash,
    stakeCredentialHash,
    tusdcx: { ...tusdcx, asset: { policy: tusdcx.policyId, name: TUSDCX_NAME } },
  };
}

/** Submits a payout of `amount` per escrow with no builder check or evaluation, so only the node judges it. */
export async function forcePayout(
  chain: Chain,
  escrows: UTxO[],
  amount: (escrow: Escrow, lower: bigint) => bigint,
  { versions, validForMs }: PayoutOptions,
) {
  const { provider, network, wallet } = chain;
  const read = escrows.map((u) => readEscrow(u, 0)!);
  const { lower, part } = await validityBounds(chain, validForMs);
  const units = { mem: "5000000", steps: "2000000000" };
  const amounts = read.map((e) => amount(e, lower));
  const parts = payoutParts(read, amounts, { versions, lower, agentFee: constant("agent_fee_lovelace") }).map((p) =>
    "witness" in p && p.witness.type === "plutus" ? { ...p, witness: { ...p.witness, redeemer: { ...p.witness.redeemer, exUnits: units } } } : p,
  ) as TxPart[];
  const built = await new TxBuilder({ network, provider, evaluator: null }).build([...parts, part], { payer: wallet });
  await built.sign();
  await built.submit();
  await built.awaitInclusion();
  return built.txHash;
}

/** The validity bounds of transaction `txHash` as its scripts read them, in POSIX ms. */
export async function txBounds({ provider, network }: Chain, txHash: string) {
  const tx = await (provider as YaciProvider).get(`txs/${txHash}`);
  const builder = new TxBuilder({ network, provider });
  return { lower: BigInt(builder.timeAt(Number(tx.validity_interval_start))), upper: BigInt(builder.timeAt(Number(tx.ttl))) };
}

/** How much of `unit` `address` holds. */
export const holds = async (provider: IFetcher, address: string, unit: string) =>
  (await provider.fetchAddressUTxOs(address))
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === unit)
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
