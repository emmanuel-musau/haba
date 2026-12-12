import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { customNetwork, MeshWallet, NetworkInput, YaciProvider } from "@meshsdk/core";

import { type ChainProvider, createProvider, type Network, NETWORK_IDS, type ProviderConfig } from "./provider.js";

export { type ChainProvider, createProvider, type Network, type ProviderConfig } from "./provider.js";

// Node-only helpers: reading configuration from the environment and wiring up a
// provider + wallet. Importing this in a browser bundle would pull in `node:fs`
// (via dotenv); frontends import the package root ("." → ./index), which
// already carries the bundled blueprint and the provider, and build their own
// BrowserWallet.

export type Env = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
  /** The treasury a first deploy launches the settings with; the deploy wallet when unset. */
  treasury?: string;
};

export type EnvResult =
  | { ok: true; env: Env }
  | { ok: false; missing: string[] };

/**
 * Load configuration from the environment. Reads the given dotenv files (the
 * shared `../.env` for CARDANO_NETWORK + the infrastructure connection details,
 * and the gitignored `.env.local` for secrets) without overriding anything
 * already set in `process.env`.
 *
 * Requires MNEMONIC. Without INDEXER_URL it connects to Koios, using
 * KOIOS_TOKEN when set. CARDANO_NETWORK is optional (preview | preprod |
 * mainnet; default preprod).
 */
export function loadEnv(
  envFiles = ["../.env", ".env.local", ".env"],
): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const network = (process.env.CARDANO_NETWORK || "preprod") as Network;
  const mnemonicRaw = process.env.MNEMONIC ?? "";
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();

  const missing: string[] = [];
  if (!(network in NETWORK_IDS))
    missing.push("CARDANO_NETWORK (one of preview|preprod|mainnet)");

  // The connection seam: a local devnet (INDEXER_URL) wins over Koios.
  let provider: ProviderConfig;
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    provider = { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  } else {
    const token = (process.env.KOIOS_TOKEN ?? "").trim();
    provider = { kind: "koios", network, token: token || undefined };
  }

  // A signing wallet is needed in both modes.
  if (!mnemonicRaw.trim()) missing.push("MNEMONIC");
  const treasury = (process.env.TREASURY_ADDRESS ?? "").trim();
  const prefix = network === "mainnet" ? "addr1" : "addr_test1";
  if (treasury && !treasury.startsWith(prefix)) missing.push(`TREASURY_ADDRESS (an ${prefix} address)`);
  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider,
      mnemonic: mnemonicRaw.trim().split(/\s+/),
      ...(treasury && { treasury }),
    },
  };
}

/**
 * The network to build for. A public network is known by name. A local
 * devnet is described as a `customNetwork` with its own slot clock (it
 * restarts with a new genesis): its slot length and epoch length from the
 * indexer's `/genesis` when it serves one (else 1 s slots), and its start from
 * the latest block's time and slot.
 */
export async function resolveNetwork(
  env: Env,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/**
 * A provider for the environment, a mnemonic-backed MeshWallet that shares it,
 * and the network to build for. The wallet is initialized and ready to use.
 */
export async function connect(env: Env): Promise<{
  provider: ChainProvider;
  wallet: MeshWallet;
  network: NetworkInput;
}> {
  // The wallet and the builder share this one provider object on purpose:
  // MeshWallet reads its UTxOs through the provider's shared cache (kept for
  // 10 s), and each transaction's submit() clears that cache, so the next
  // build sees the UTxOs the last one spent as gone.
  const provider = createProvider(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { provider, wallet, network: await resolveNetwork(env, provider) };
}

/**
 * On a local Yaci devnet, fund an address from the built-in faucet so a fresh
 * wallet has something to spend. No-op on Koios (use a pre-funded wallet
 * there). Requires YACI_ADMIN_URL to have been published to ../.env by the
 * devnet's `just dev`.
 *
 * `ada` is the amount in **ADA** (Yaci's topup unit), not lovelace.
 */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}
