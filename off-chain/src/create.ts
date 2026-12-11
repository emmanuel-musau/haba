import {
  byteString,
  conStr0,
  deserializeAddress,
  deserializeDatum,
  getOutputMinLovelace,
  guard,
  IFetcher,
  integer,
  ISubmitter,
  list,
  MeshWallet,
  message,
  mint,
  NetworkInput,
  output,
  referenceInput,
  resolveDataHash,
  scriptAddress,
  serializeAddressObj,
  spend,
  TxBuilder,
  UTxO,
} from "@meshsdk/core";

import {
  type Credential,
  encodePaymentStreamDatum,
  feeConfigFromData,
  mintRedeemerToData,
  type PaymentStreamDatum,
} from "./datum.js";
import type { Deployment, PaymentStreamVersion } from "./deploy.js";
import { reserveRequired } from "./earned.js";

type Ref = { txHash: string; outputIndex: number };

/** One payment stream to create: continuous with a `payPeriod`, or clocked with a `workMs` budget (D29). */
export type StreamRow = {
  payee: string;
  total: bigint;
  start: bigint;
  end: bigint;
  /** The payer when left out (D27). */
  guardian?: Credential | null;
  /** At most 64 bytes, as one CIP-20 line. */
  label?: string;
} & ({ payPeriod: bigint; workMs?: never } | { workMs: bigint; payPeriod?: never });

export type CreateOptions = {
  /** The asset every row streams (D14); ADA is the empty policy and name. */
  asset: { policy: string; name: string };
  settings: Pick<NonNullable<Deployment["settings"]>, "policyId" | "tokenName" | "address">;
  version: Pick<PaymentStreamVersion, "scriptHash"> & { reference?: Ref };
};

/** Asset name of the `i`-th payment stream created by the transaction spending `seed` (D3). */
export const paymentStreamId = (seed: Ref, i: number): string =>
  resolveDataHash(list([conStr0([byteString(seed.txHash), integer(seed.outputIndex)]), integer(i)]), "JSON");

/** The ContractsLibrary settings UTxO of a deployment. */
export const settingsUtxo = async (provider: IFetcher, settings: CreateOptions["settings"]): Promise<UTxO | undefined> =>
  (await provider.fetchAddressUTxOs(settings.address, settings.policyId + settings.tokenName))[0];

/**
 * Creates one escrow per row in one transaction signed by `wallet`, at the payment stream address with the
 * wallet's stake credential (D12), and pays the protocol fee to the treasury (D11). Returns the IDs in row order.
 */
export async function createStreams(
  { provider, network, wallet }: { provider: IFetcher & ISubmitter; network: NetworkInput; wallet: MeshWallet },
  rows: StreamRow[],
  { asset, settings, version }: CreateOptions,
): Promise<{ txHash: string; ids: string[] }> {
  if (rows.length === 0) throw new Error("No payment streams to create");
  if (!version.reference) throw new Error(`Payment stream ${version.scriptHash} has no reference script`);
  const labels = rows.map((r) => r.label ?? "");
  const long = labels.find((l) => new TextEncoder().encode(l).length > 64);
  if (long !== undefined) throw new Error(`A label is at most 64 bytes: ${long}`);

  const refundTo = await wallet.getChangeAddress();
  const own = deserializeAddress(refundTo);
  const payer: Credential = { type: "key", hash: own.pubKeyHash };
  const networkId = refundTo.startsWith("addr_test1") ? 0 : 1;
  const stake = own.stakeCredentialHash || own.stakeScriptCredentialHash;
  const escrowAddress = serializeAddressObj(
    scriptAddress(version.scriptHash, stake, !!own.stakeScriptCredentialHash),
    networkId,
  );

  const settingsNow = await settingsUtxo(provider, settings);
  if (!settingsNow?.output.plutusData) throw new Error("The fee settings are not on chain");
  const fee = feeConfigFromData(deserializeDatum<any>(settingsNow.output.plutusData).fields[0], networkId);

  const [seed] = await provider.fetchAddressUTxOs(refundTo);
  if (!seed) throw new Error("The payer's wallet has no UTxOs");
  const ids = rows.map((_, i) => paymentStreamId(seed.input, i));

  const isAda = asset.policy === "" && asset.name === "";
  const unit = isAda ? "lovelace" : asset.policy + asset.name;
  const escrows = rows.map((row, i) => {
    const datum: PaymentStreamDatum = {
      payer,
      refundTo,
      payee: row.payee,
      guardian: row.guardian === undefined ? payer : row.guardian,
      asset: { ...asset, total: row.total },
      start: row.start,
      end: row.end,
      payPeriod: row.workMs === undefined ? row.payPeriod : 1000n,
      pausedAt: row.workMs === undefined ? null : row.start,
      pausedFor: 0n,
      paidPeriods: 0n,
      paid: 0n,
      kind: row.workMs === undefined ? { type: "continuous" } : { type: "clocked", workMs: row.workMs, clockedInAt: null },
    };
    const lovelace = reserveRequired(datum) + (isAda ? row.total : 0n);
    return output({
      address: escrowAddress,
      value: { lovelace, ...(!isAda && { [unit]: row.total }), [version.scriptHash + ids[i]]: 1n },
      datum: { type: "inline", data: { type: "CBOR", content: encodePaymentStreamDatum(datum) } },
    });
  });

  const feeAmount = (rows.reduce((sum, r) => sum + r.total, 0n) * fee.feeBps) / 10_000n;
  const minCoin = getOutputMinLovelace({ address: fee.treasury, amount: [{ unit: "lovelace", quantity: "0" }] });
  const treasury = isAda ? { lovelace: feeAmount > minCoin ? feeAmount : minCoin } : { [unit]: feeAmount };

  const built = await new TxBuilder({ network, provider }).build(
    [
      spend.pubKey({ utxo: seed }),
      referenceInput({ utxo: settingsNow }),
      mint.plutus({
        script: {
          reference: { txHash: version.reference.txHash, outputIndex: version.reference.outputIndex },
          scriptHash: version.scriptHash,
        },
        policyId: version.scriptHash,
        redeemer: { data: { type: "JSON", content: mintRedeemerToData({ type: "Create", seed: seed.input }) } },
        assets: Object.fromEntries(ids.map((id) => [id, 1n])),
      }),
      ...escrows,
      ...(feeAmount > 0n ? [output({ address: fee.treasury, value: treasury })] : []),
      guard.pubKey({ keyHash: payer.hash }),
      ...(labels.some((l) => l !== "") ? [message({ text: labels })] : []),
    ],
    { payer: wallet },
  );
  await built.sign();
  await built.submit();
  await built.awaitInclusion();
  return { txHash: built.txHash, ids };
}
