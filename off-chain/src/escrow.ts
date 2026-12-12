import {
  byteString,
  deserializeAddress,
  getOutputMinLovelace,
  mint,
  output,
  spend,
  UTxO,
} from "@meshsdk/core";

import {
  decodePaymentStreamDatum,
  encodePaymentStreamDatum,
  mintRedeemerToData,
  type PaymentStreamDatum,
  type SpendRedeemer,
  spendRedeemerToData,
} from "./datum.js";
import type { PaymentStreamVersion } from "./deploy.js";

type Ref = { txHash: string; outputIndex: number };

/** A published payment stream script: what a transaction needs to run it from its reference output. */
export type ScriptVersion = Pick<PaymentStreamVersion, "scriptHash" | "rewardAddress"> & { reference?: Ref };

/** A payment stream escrow UTxO with its script hash, ID and decoded datum. */
export type Escrow = { utxo: UTxO; scriptHash: string; id: string; datum: PaymentStreamDatum };

/** The labels of the outputs the builders make, which a built transaction's `outputs` carry. */
export const outputLabels = { escrow: "escrow", payee: "payee", refund: "refund", fee: "fee" } as const;

export const networkIdOf = (address: string): 0 | 1 => (address.startsWith("addr_test1") ? 0 : 1);

export const lovelaceOf = (utxo: UTxO) =>
  BigInt(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0);

/** The unit of a payment stream's asset; ADA is the empty policy and name. */
export function unitOf(asset: { policy: string; name: string }) {
  const isAda = asset.policy === "" && asset.name === "";
  return { isAda, unit: isAda ? "lovelace" : asset.policy + asset.name };
}

/** `utxo` read as a payment stream escrow, or null when it holds no ID token of its script or no datum. */
export function readEscrow(utxo: UTxO, networkId: number): Escrow | null {
  const { scriptHash } = deserializeAddress(utxo.output.address);
  const token = scriptHash && utxo.output.amount.find((a) => a.unit.length > 56 && a.unit.startsWith(scriptHash));
  if (!token || !utxo.output.plutusData) return null;
  return { utxo, scriptHash, id: token.unit.slice(56), datum: decodePaymentStreamDatum(utxo.output.plutusData, networkId) };
}

/** The reference script of the version `scriptHash` names in `versions`. */
export function scriptOf(versions: Pick<ScriptVersion, "scriptHash" | "reference">[], scriptHash: string) {
  const reference = versions.find((v) => v.scriptHash === scriptHash)?.reference;
  if (!reference) throw new Error(`No reference script for payment stream ${scriptHash}`);
  return { reference: { txHash: reference.txHash, outputIndex: reference.outputIndex }, scriptHash };
}

/** The escrow spent with `redeemer`. */
export const spendEscrow = (escrow: Escrow, versions: ScriptVersion[], redeemer: SpendRedeemer) =>
  spend.plutus({
    utxo: escrow.utxo,
    script: scriptOf(versions, escrow.scriptHash),
    redeemer: { data: { type: "JSON", content: spendRedeemerToData(redeemer) } },
    datum: "inline",
  });

/** Burns the IDs, which closes their payment streams. */
export const burn = (versions: ScriptVersion[], scriptHash: string, ids: string[]) =>
  mint.plutus({
    script: scriptOf(versions, scriptHash),
    policyId: scriptHash,
    redeemer: { data: { type: "JSON", content: mintRedeemerToData({ type: "Close" }) } },
    assets: Object.fromEntries(ids.map((id) => [id, -1n])),
  });

/** An inline datum equal to the payment stream ID, which tags an output for it. */
const tag = (id: string) => ({ type: "inline" as const, data: { type: "JSON" as const, content: byteString(id) } });

/** An escrow at `address` for `datum`: the ID, the unpaid asset and `lovelace`. */
export function escrowOutput(address: string, scriptHash: string, id: string, datum: PaymentStreamDatum, lovelace: bigint) {
  const { isAda, unit } = unitOf(datum.asset);
  return output({
    address,
    value: { lovelace, ...(!isAda && { [unit]: datum.asset.total - datum.paid }), [scriptHash + id]: 1n },
    datum: { type: "inline", data: { type: "CBOR", content: encodePaymentStreamDatum(datum) } },
    label: outputLabels.escrow,
  });
}

/** The tagged output paying `amount` to the payee, with its lovelace; none when `amount` is 0. */
export function payeeOutput(datum: PaymentStreamDatum, id: string, amount: bigint) {
  if (amount === 0n) return { lovelace: 0n, outputs: [] };
  const { isAda, unit } = unitOf(datum.asset);
  const minCoin = getOutputMinLovelace({
    address: datum.payee,
    amount: [{ unit: "lovelace", quantity: "0" }, ...(isAda ? [] : [{ unit, quantity: String(datum.asset.total) }])],
    datum: { type: "Inline", data: tag(id).data },
  });
  const lovelace = isAda && amount > minCoin ? amount : minCoin;
  return {
    lovelace,
    outputs: [
      output({ address: datum.payee, value: { lovelace, ...(!isAda && { [unit]: amount }) }, datum: tag(id), label: outputLabels.payee }),
    ],
  };
}

/** The tagged output returning `lovelace` and `rest` of the asset to `refund_to`. */
export function refundOutput(datum: PaymentStreamDatum, id: string, lovelace: bigint, rest: bigint) {
  const { isAda, unit } = unitOf(datum.asset);
  return output({
    address: datum.refundTo,
    value: { lovelace, ...(!isAda && rest > 0n && { [unit]: rest }) },
    datum: tag(id),
    label: outputLabels.refund,
  });
}
