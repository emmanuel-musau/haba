import { KoiosProvider, resolveRewardAddress, YaciProvider } from "@meshsdk/core";

export const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

const KOIOS_NETWORKS = { preview: "preview", preprod: "preprod", mainnet: "api" } as const;

/** The Koios API of `network`. */
export const koiosUrl = (network: Network) => `https://${KOIOS_NETWORKS[network]}.koios.rest/api/v1`;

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
  | {
      kind: "koios";
      network: Network;
      token?: string;
      /** A base URL that forwards to `koiosUrl(network)` and drops the Authorization header, for a browser Koios refuses. */
      url?: string;
    };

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
  if (config.url) return new KoiosProvider(config.url);
  const network = KOIOS_NETWORKS[config.network];
  if (config.token) return new KoiosProvider(network, config.token);
  // Mesh's types require a token, but only a missing one leaves out the Authorization header Koios rejects.
  return new (KoiosProvider as new (network: string) => KoiosProvider)(network);
}

