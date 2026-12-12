import { createProvider, type Network, NETWORK_IDS, type ReadOptions } from "haba-off-chain";

import type { Deployment } from "../../off-chain/src/deploy";

const records = import.meta.glob<Deployment>("../../deployments/*.json", { eager: true, import: "default" });

export const network = (import.meta.env.CARDANO_NETWORK || "preprod") as Network;

/** The network ID a connected wallet must report (CIP-30). */
export const networkId: number = NETWORK_IDS[network];

/** The deployment record of `network`, or null when it has none. */
export const deployment: Deployment | null = records[`../../deployments/${network}.json`] ?? null;

/** The published payment stream versions, which reads look for and actions run. */
export const versions = deployment?.paymentStreams ?? [];

export const readOptions: ReadOptions = { versions };

/** Koios without a token, since anything in the static build is public, through the app server's forward: Koios answers other origins without CORS. */
export const provider = createProvider({ kind: "koios", network, url: `${location.origin}${import.meta.env.BASE_URL}koios` });

/** The explorer page of a transaction on `network`. */
export const explorerTx = (txHash: string) =>
  `https://${network === "mainnet" ? "" : `${network}.`}cexplorer.io/tx/${txHash}`;

const current = deployment?.paymentStreams.find((v) => v.version === deployment.current);

/** What `createStreams` needs from the deployment, or null when it has no fee settings or current version. */
export const createConfig =
  deployment?.settings && current ? { settings: deployment.settings, version: current } : null;

/** The assets a stream can carry: the test stablecoin when the deployment has one, and ADA. */
export const streamAssets: { policy: string; name: string }[] = [
  ...(deployment?.tusdcx ? [{ policy: deployment.tusdcx.policyId, name: deployment.tusdcx.tokenName }] : []),
  { policy: "", name: "" },
];
