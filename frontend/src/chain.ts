import { createProvider, type Network, NETWORK_IDS, type ReadOptions } from "haba-off-chain";

import type { Deployment } from "../../off-chain/src/deploy";

const records = import.meta.glob<Deployment>("../../deployments/*.json", { eager: true, import: "default" });

export const network = (import.meta.env.CARDANO_NETWORK || "preprod") as Network;

/** The network ID a connected wallet must report (CIP-30). */
export const networkId: number = NETWORK_IDS[network];

/** The deployment record of `network`, or null when it has none. */
export const deployment: Deployment | null = records[`../../deployments/${network}.json`] ?? null;

export const readOptions: ReadOptions = { versions: deployment?.paymentStreams ?? [] };

/** Koios without a token, since anything in the static build is public, through the app server's forward: Koios answers other origins without CORS. */
export const provider = createProvider({ kind: "koios", network, url: `${location.origin}${import.meta.env.BASE_URL}koios` });
