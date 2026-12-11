import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { config as loadDotenv } from "dotenv";
import { deserializeAddress, IFetcher, MeshWallet } from "@meshsdk/core";

import { hasBundledBlueprint } from "./blueprint.js";
import { deploy } from "./deploy.js";
import { connect, topupOnDevnet } from "./node.js";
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

/** How much of `unit` `address` holds. */
export const holds = async (provider: IFetcher, address: string, unit: string) =>
  (await provider.fetchAddressUTxOs(address))
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === unit)
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
