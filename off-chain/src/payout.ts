import {
  byteString,
  conStr0,
  deserializeAddress,
  getOutputMinLovelace,
  IFetcher,
  ISubmitter,
  MeshWallet,
  mint,
  NetworkInput,
  output,
  spend,
  TxBuilder,
  UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";

import {
  decodePaymentStreamDatum,
  encodePaymentStreamDatum,
  mintRedeemerToData,
  type PaymentStreamDatum,
  spendRedeemerToData,
} from "./datum.js";
import type { PaymentStreamVersion } from "./deploy.js";
import { constant, payoutDue, payoutPeriod, vested, windowClosed } from "./earned.js";

type Ref = { txHash: string; outputIndex: number };

export type PayoutVersion = Pick<PaymentStreamVersion, "scriptHash" | "rewardAddress"> & { reference?: Ref };

export type PayoutOptions = {
  /** The published payment stream versions the escrows were created under. */
  versions: PayoutVersion[];
  /** Escrows per transaction. */
  maxPerTx?: number;
  /** Lovelace the payout agent takes from each escrow, at most `agent_fee_lovelace` (D22). */
  agentFee?: bigint;
  /** Width of the validity range, at most `max_validity_ms` (D7). */
  validForMs?: number;
};

/** `items` grouped by `key`, each group cut into runs of at most `max`. */
export function batches<T>(items: T[], key: (item: T) => string, max: number): T[][] {
  if (!(max >= 1)) throw new Error(`A batch holds at least one item, not ${max}`);
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups.values()].flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / max) }, (_, i) => group.slice(i * max, (i + 1) * max)),
  );
}

type Due = { utxo: UTxO; scriptHash: string; id: string; datum: PaymentStreamDatum };

/** A payout run that failed after `txHashes` paid `ids`. */
export class PayoutError extends Error {
  constructor(
    message: string,
    readonly txHashes: string[],
    readonly ids: string[],
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

const lovelaceOf = (utxo: UTxO) => BigInt(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0);

/**
 * Pays every due escrow in `escrows` its vested pay (D9), in as few transactions as `maxPerTx` allows, each
 * signed and paid for by `wallet`, which takes the agent fee. The last payout of a payment stream burns its
 * ID and refunds the rest. Each transaction reads its own time, so a later one never runs past an earlier
 * one's range. Returns the transactions and the IDs paid; a failure partway throws a `PayoutError` with both.
 */
export async function payout(
  { provider, network, wallet }: { provider: IFetcher & ISubmitter; network: NetworkInput; wallet: MeshWallet },
  escrows: UTxO[],
  {
    versions,
    maxPerTx = 10,
    agentFee = constant("agent_fee_lovelace"),
    validForMs = Number(constant("max_validity_ms")),
  }: PayoutOptions,
): Promise<{ txHashes: string[]; ids: string[] }> {
  if (agentFee < 0n || agentFee > constant("agent_fee_lovelace")) {
    throw new Error(`The agent fee is at most ${constant("agent_fee_lovelace")} lovelace per payment stream`);
  }
  if (validForMs <= 0 || validForMs > Number(constant("max_validity_ms"))) {
    throw new Error(`The validity range is at most ${constant("max_validity_ms")} ms`);
  }
  const builder = new TxBuilder({ network, provider });
  const lowerNow = () => builder.timeAt(builder.slotAt(Date.now() - 1000, "up"));
  const networkId = (await wallet.getChangeAddress()).startsWith("addr_test1") ? 0 : 1;

  const startedAt = lowerNow();
  const due: Due[] = escrows.flatMap((utxo) => {
    const { scriptHash } = deserializeAddress(utxo.output.address);
    const token = utxo.output.amount.find((a) => a.unit.length > 56 && a.unit.startsWith(scriptHash));
    if (!token || !utxo.output.plutusData) return [];
    const datum = decodePaymentStreamDatum(utxo.output.plutusData, networkId);
    return payoutDue(datum, BigInt(startedAt)) ? [{ utxo, scriptHash, id: token.unit.slice(56), datum }] : [];
  });
  for (const { scriptHash } of due) {
    if (!versions.find((v) => v.scriptHash === scriptHash)?.reference) {
      throw new Error(`No reference script for payment stream ${scriptHash}`);
    }
  }

  const txHashes: string[] = [];
  const ids: string[] = [];
  for (const batch of batches(due, (d) => d.scriptHash, maxPerTx)) {
    const version = versions.find((v) => v.scriptHash === batch[0]!.scriptHash)!;
    const reference = version.reference!;
    const lower = lowerNow();
    const script = {
      reference: { txHash: reference.txHash, outputIndex: reference.outputIndex },
      scriptHash: version.scriptHash,
    };
    const burned: string[] = [];
    const parts = batch.flatMap(({ utxo, id, datum }) => {
      const t = BigInt(lower);
      const amount = vested(datum, t) - datum.paid;
      const paid = datum.paid + amount;
      const { policy, name, total } = datum.asset;
      const isAda = policy === "" && name === "";
      const unit = isAda ? "lovelace" : policy + name;
      const tag = { type: "inline" as const, data: { type: "JSON" as const, content: byteString(id) } };
      const minCoin = (address: string, units: string[]) =>
        getOutputMinLovelace({
          address,
          amount: [{ unit: "lovelace", quantity: "0" }, ...units.map((u) => ({ unit: u, quantity: String(total) }))],
          datum: { type: "Inline", data: tag.data },
        });
      const payeeLovelace =
        amount === 0n ? 0n : isAda ? (amount > minCoin(datum.payee, []) ? amount : minCoin(datum.payee, [])) : minCoin(datum.payee, [unit]);
      const left = lovelaceOf(utxo) - payeeLovelace - agentFee;
      const payee =
        amount === 0n
          ? []
          : [output({ address: datum.payee, value: { lovelace: payeeLovelace, ...(!isAda && { [unit]: amount }) }, datum: tag })];
      const redeemer = { data: { type: "JSON" as const, content: spendRedeemerToData("Payout") } };
      const input = spend.plutus({ utxo, script, redeemer, datum: "inline" });

      if (paid === total || windowClosed(datum, t)) {
        burned.push(id);
        const rest = total - paid;
        const refund = output({
          address: datum.refundTo,
          value: { lovelace: left, ...(!isAda && rest > 0n && { [unit]: rest }) },
          datum: tag,
        });
        return [input, ...payee, refund];
      }
      const next = { ...datum, paidPeriods: payoutPeriod(datum, t), paid };
      const continuing = output({
        address: utxo.output.address,
        value: { lovelace: left, ...(!isAda && { [unit]: total - paid }), [version.scriptHash + id]: 1n },
        datum: { type: "inline", data: { type: "CBOR", content: encodePaymentStreamDatum(next) } },
      });
      return [input, ...payee, continuing];
    });

    try {
      const built = await builder.build(
        [
          ...parts,
          withdrawal.plutus({
            script,
            rewardAddress: version.rewardAddress,
            amount: 0n,
            redeemer: { data: { type: "JSON", content: conStr0([]) } },
          }),
          ...(burned.length > 0
            ? [
                mint.plutus({
                  script,
                  policyId: version.scriptHash,
                  redeemer: { data: { type: "JSON", content: mintRedeemerToData({ type: "Close" }) } },
                  assets: Object.fromEntries(burned.map((id) => [id, -1n])),
                }),
              ]
            : []),
          validity({ from: lower, until: lower + validForMs }),
        ],
        { payer: wallet },
      );
      await built.sign();
      await built.submit();
      await built.awaitInclusion();
      txHashes.push(built.txHash);
      ids.push(...batch.map((d) => d.id));
    } catch (cause) {
      throw new PayoutError(`Payout stopped after ${txHashes.length} transactions`, txHashes, ids, { cause });
    }
  }
  return { txHashes, ids };
}
