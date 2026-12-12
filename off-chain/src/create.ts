import {
  byteString,
  conStr0,
  deserializeAddress,
  deserializeDatum,
  getOutputMinLovelace,
  Signer,
  IFetcher,
  integer,
  list,
  message,
  mint,
  output,
  referenceInput,
  resolveDataHash,
  scriptAddress,
  serializeAddressObj,
  spend,
  UTxO,
} from "@meshsdk/core";

import { type Credential, feeConfigFromData, mintRedeemerToData, type PaymentStreamDatum } from "./datum.js";
import type { Deployment } from "./deploy.js";
import { reserveRequired } from "./earned.js";
import { escrowOutput, networkIdOf, outputLabels, type ScriptVersion, scriptOf, unitOf } from "./escrow.js";
import { authorization, type Authorizer, authorizerHash, type Chain, send } from "./tx.js";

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
  version: Pick<ScriptVersion, "scriptHash" | "reference">;
  /** A script payer, authorising the create in place of the wallet's key. */
  authorizer?: Authorizer;
  /** Receives unearned funds and the reserve, and gives the escrows its stake credential; the wallet's address when left out, required with `authorizer`. */
  refundTo?: string;
  /** Signers besides the wallet, such as the other keys of a native multisig. */
  cosigners?: Signer[];
};

/** The datum a create gives `row`, paid by `payer` in `asset`. */
export const streamDatum = (
  row: StreamRow,
  asset: CreateOptions["asset"],
  payer: Credential,
  refundTo: string,
): PaymentStreamDatum => ({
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
});

/** Whether a role or address of `datum` is the payment stream script `scriptHash` itself (D8). */
export const namesScript = (datum: PaymentStreamDatum, scriptHash: string): boolean =>
  [datum.payer, datum.guardian].some((c) => c?.type === "script" && c.hash === scriptHash) ||
  [datum.payee, datum.refundTo].some((a) => deserializeAddress(a).scriptHash === scriptHash);

/** The most payment streams one create transaction fits, from docs/measurements.md. */
export const maxStreamsPerCreate = 19;

/** Asset name of the `i`-th payment stream created by the transaction spending `seed` (D3). */
export const paymentStreamId = (seed: Ref, i: number): string =>
  resolveDataHash(list([conStr0([byteString(seed.txHash), integer(seed.outputIndex)]), integer(i)]), "JSON");

/** The ContractsLibrary settings UTxO of a deployment. */
export const settingsUtxo = async (provider: IFetcher, settings: CreateOptions["settings"]): Promise<UTxO | undefined> =>
  (await provider.fetchAddressUTxOs(settings.address, settings.policyId + settings.tokenName))[0];

/**
 * Creates one escrow per row in one transaction authorised by the wallet's key or `authorizer`, at the payment stream address with the
 * stake credential of `refundTo` (D12), and pays the protocol fee to the treasury (D11). Returns the IDs in row order.
 */
export async function createStreams(
  chain: Chain,
  rows: StreamRow[],
  { asset, settings, version, authorizer, refundTo: refundOption, cosigners }: CreateOptions,
): Promise<{ txHash: string; ids: string[] }> {
  if (rows.length === 0) throw new Error("No payment streams to create");
  const labels = rows.map((r) => r.label ?? "");
  const long = labels.find((l) => new TextEncoder().encode(l).length > 64);
  if (long !== undefined) throw new Error(`A label is at most 64 bytes: ${long}`);

  if (authorizer && !refundOption) throw new Error("A script payer needs a refundTo address");

  const { provider, wallet } = chain;
  const script = scriptOf([version], version.scriptHash);
  const walletAddress = await wallet.getChangeAddress();
  const refundTo = refundOption ?? walletAddress;
  const payer: Credential = authorizer
    ? { type: "script", hash: authorizerHash(authorizer) }
    : { type: "key", hash: deserializeAddress(walletAddress).pubKeyHash };
  const networkId = networkIdOf(refundTo);
  const refund = deserializeAddress(refundTo);
  const escrowAddress = serializeAddressObj(
    scriptAddress(version.scriptHash, refund.stakeCredentialHash || refund.stakeScriptCredentialHash, !!refund.stakeScriptCredentialHash),
    networkId,
  );

  const settingsNow = await settingsUtxo(provider, settings);
  if (!settingsNow?.output.plutusData) throw new Error("The fee settings are not on chain");
  const fee = feeConfigFromData(deserializeDatum<any>(settingsNow.output.plutusData).fields[0], networkId);

  const [seed] = await provider.fetchAddressUTxOs(walletAddress);
  if (!seed) throw new Error("The payer's wallet has no UTxOs");
  const ids = rows.map((_, i) => paymentStreamId(seed.input, i));

  const { isAda, unit } = unitOf(asset);
  const escrows = rows.map((row, i) => {
    const datum = streamDatum(row, asset, payer, refundTo);
    if (namesScript(datum, version.scriptHash))
      throw new Error("A payee, guardian, payer or refund address cannot be the payment stream script");
    return escrowOutput(escrowAddress, version.scriptHash, ids[i]!, datum, reserveRequired(datum) + (isAda ? row.total : 0n));
  });

  const feeAmount = (rows.reduce((sum, r) => sum + r.total, 0n) * fee.feeBps) / 10_000n;
  const minCoin = getOutputMinLovelace({ address: fee.treasury, amount: [{ unit: "lovelace", quantity: "0" }] });
  const treasury = isAda ? { lovelace: feeAmount > minCoin ? feeAmount : minCoin } : { [unit]: feeAmount };

  const txHash = await send(
    chain,
    [
      spend.pubKey({ utxo: seed }),
      referenceInput({ utxo: settingsNow }),
      mint.plutus({
        script,
        policyId: version.scriptHash,
        redeemer: { data: { type: "JSON", content: mintRedeemerToData({ type: "Create", seed: seed.input }) } },
        assets: Object.fromEntries(ids.map((id) => [id, 1n])),
      }),
      ...escrows,
      ...(feeAmount > 0n ? [output({ address: fee.treasury, value: treasury, label: outputLabels.fee })] : []),
      await authorization(chain, authorizer),
      ...(labels.some((l) => l !== "") ? [message({ text: labels })] : []),
    ],
    cosigners,
  );
  return { txHash, ids };
}
