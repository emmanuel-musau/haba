import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  customNetwork,
  KoiosProvider,
  MeshWallet,
  NetworkInput,
  resolveRewardAddress,
  YaciProvider,
} from "@meshsdk/core";

import { GiftCardContract } from "./contract.js";

// Node-only helpers: reading configuration from the environment and wiring up a
// provider + wallet. Importing this in a browser bundle would pull in `node:fs`
// (via dotenv); frontends import the package root ("." → ./contract), which
// already carries the bundled blueprint, and build their own BrowserWallet.

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

const KOIOS_NETWORKS = { preview: "preview", preprod: "preprod", mainnet: "api" } as const;

// How this project reaches the chain. The choice is driven entirely by the
// shared ../.env, which is the cardano-init interface contract's connection
// seam — this code never names the tool that wrote it:
//
//   • INDEXER_URL set → a local devnet is up (e.g. Yaci DevKit). Use a
//     YaciProvider against its Blockfrost-compatible API; no API key is
//     needed, and the devnet's faucet (YACI_ADMIN_URL) can fund wallets.
//   • INDEXER_URL absent → Koios for CARDANO_NETWORK, with KOIOS_TOKEN when
//     it is set.
export type ChainProvider = KoiosProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "koios"; network: Network; token?: string };

export type GiftCardEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
  /** The treasury a first deploy launches the settings with; the deploy wallet when unset. */
  treasury?: string;
};

export type EnvResult =
  | { ok: true; env: GiftCardEnv }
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
 * Yaci Store answers in fields Mesh's YaciProvider does not read: a transaction's `invalid`
 * instead of `valid_contract`, and no registration status on an account.
 */
class DevnetProvider extends YaciProvider {
  override async fetchTxInfo(hash: string) {
    const info = await super.fetchTxInfo(hash);
    const { invalid } = await this.get(`txs/${hash}`);
    return typeof invalid === "boolean" ? { ...info, validContract: !invalid } : info;
  }

  override async fetchAccountInfo(address: string) {
    const info = await super.fetchAccountInfo(address);
    const stake = address.startsWith("addr") ? resolveRewardAddress(address) : address;
    const later = (a: number[], b: number[]) => {
      const i = a.findIndex((v, j) => v !== b[j]);
      return i >= 0 && a[i]! > b[i]!;
    };
    const latest = async (kind: string) => {
      let last: number[] | undefined;
      for (let page = 1; ; page++) {
        const certs: any[] = await this.get(`stake/${kind}?count=100&page=${page}`);
        for (const c of certs) {
          const at = [c.slot, c.tx_index, c.cert_index];
          if (c.address === stake && (!last || later(at, last))) last = at;
        }
        if (certs.length < 100) return last;
      }
    };
    const registered = await latest("registrations");
    const deregistered = await latest("deregistrations");
    return { ...info, active: !!registered && (!deregistered || later(registered, deregistered)) };
  }
}

/** Construct the chain provider described by the resolved environment. */
export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    // Two-arg form wires up the faucet/topup admin API when available.
    return config.adminUrl
      ? new DevnetProvider(config.url, config.adminUrl)
      : new DevnetProvider(config.url);
  }
  const network = KOIOS_NETWORKS[config.network];
  if (config.token) return new KoiosProvider(network, config.token);
  // Mesh's types require a token, but only a missing one leaves out the Authorization header Koios rejects.
  return new (KoiosProvider as new (network: string) => KoiosProvider)(network);
}

/**
 * The network to build for. A public network is known by name. A local
 * devnet is described as a `customNetwork` with its own slot clock (it
 * restarts with a new genesis): its slot length and epoch length from the
 * indexer's `/genesis` when it serves one (else 1 s slots), and its start from
 * the latest block's time and slot.
 */
export async function resolveNetwork(
  env: GiftCardEnv,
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
export async function connect(env: GiftCardEnv): Promise<{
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
 * Wire up a provider (Yaci devnet or Koios, per the environment), a
 * mnemonic-backed MeshWallet, and a GiftCardContract. The contract uses the
 * blueprint bundled at build time. Backend convenience; a frontend passes its
 * CIP-30 wallet API and constructs GiftCardContract directly.
 */
export async function createGiftCardContractFromEnv(options: {
  env: GiftCardEnv;
}): Promise<{
  contract: GiftCardContract;
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  const { provider, wallet, network } = await connect(options.env);
  const contract = new GiftCardContract({ provider, network, wallet });
  return { contract, wallet, provider };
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
