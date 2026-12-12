import { conStr0, TxPart, UTxO, withdrawal } from "@meshsdk/core";

import { constant, payoutDue, payoutPeriod, vested, windowClosed } from "./earned.js";
import {
  burn,
  type Escrow,
  escrowOutput,
  lovelaceOf,
  networkIdOf,
  payeeOutput,
  readEscrow,
  refundOutput,
  type ScriptVersion,
  scriptOf,
  spendEscrow,
} from "./escrow.js";
import { type Chain, send, validityBounds } from "./tx.js";

export type PayoutOptions = {
  /** The published payment stream versions the escrows were created under. */
  versions: ScriptVersion[];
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

/** Whether the payout agent pays `escrow` at `now`: its payout fell due at least its share of `spreadMs` ago (D26). */
export const payoutReady = ({ id, datum }: Pick<Escrow, "id" | "datum">, now: bigint, spreadMs: bigint) =>
  payoutDue(datum, now - (spreadMs > 0n ? BigInt("0x" + id) % spreadMs : 0n));

/** The parts of a payout at `lower` in which escrow `batch[i]`, all of one script version, pays `amounts[i]`. */
export function payoutParts(
  batch: Escrow[],
  amounts: bigint[],
  { versions, lower, agentFee }: { versions: ScriptVersion[]; lower: bigint; agentFee: bigint },
): TxPart[] {
  const { scriptHash } = batch[0]!;
  const version = versions.find((v) => v.scriptHash === scriptHash)!;
  const burned: string[] = [];
  const parts = batch.flatMap((escrow, i) => {
    const { utxo, id, datum } = escrow;
    const amount = amounts[i]!;
    const paid = datum.paid + amount;
    const payee = payeeOutput(datum, id, amount);
    const left = lovelaceOf(utxo) - payee.lovelace - agentFee;
    const input = spendEscrow(escrow, versions, "Payout");
    if (paid === datum.asset.total || windowClosed(datum, lower)) {
      burned.push(id);
      return [input, ...payee.outputs, refundOutput(datum, id, left, datum.asset.total - paid)];
    }
    const next = { ...datum, paidPeriods: payoutPeriod(datum, lower), paid };
    return [input, ...payee.outputs, escrowOutput(utxo.output.address, scriptHash, id, next, left)];
  });
  return [
    ...parts,
    withdrawal.plutus({
      script: scriptOf(versions, scriptHash),
      rewardAddress: version.rewardAddress,
      amount: 0n,
      redeemer: { data: { type: "JSON", content: conStr0([]) } },
    }),
    ...(burned.length > 0 ? [burn(versions, scriptHash, burned)] : []),
  ];
}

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

/**
 * Pays every due escrow in `escrows` its vested pay (D9), in as few transactions as `maxPerTx` allows, each
 * signed and paid for by `wallet`, which takes the agent fee. The last payout of a payment stream burns its
 * ID and refunds the rest. Each transaction reads its own time, so a later one never runs past an earlier
 * one's range. Returns the transactions and the IDs paid; a failed transaction does not stop the rest, and any failure
 * throws a `PayoutError` with both once all are tried.
 */
export async function payout(
  chain: Chain,
  escrows: UTxO[],
  {
    versions,
    maxPerTx = 8,
    agentFee = constant("agent_fee_lovelace"),
    validForMs = Number(constant("max_validity_ms")),
  }: PayoutOptions,
): Promise<{ txHashes: string[]; ids: string[] }> {
  if (agentFee < 0n || agentFee > constant("agent_fee_lovelace")) {
    throw new Error(`The agent fee is at most ${constant("agent_fee_lovelace")} lovelace per payment stream`);
  }
  const networkId = networkIdOf(await chain.wallet.getChangeAddress());
  const startedAt = (await validityBounds(chain, validForMs)).lower;
  const due = escrows
    .map((utxo) => readEscrow(utxo, networkId))
    .filter((e): e is Escrow => e !== null && payoutDue(e.datum, startedAt));
  for (const { scriptHash } of due) scriptOf(versions, scriptHash);

  const txHashes: string[] = [];
  const ids: string[] = [];
  const failures: unknown[] = [];
  for (const batch of batches(due, (d) => d.scriptHash, maxPerTx)) {
    const { lower, part } = await validityBounds(chain, validForMs);
    const amounts = batch.map(({ datum }) => vested(datum, lower) - datum.paid);
    try {
      txHashes.push(await send(chain, [...payoutParts(batch, amounts, { versions, lower, agentFee }), part]));
      ids.push(...batch.map((d) => d.id));
    } catch (cause) {
      failures.push(cause);
    }
  }
  if (failures.length > 0) {
    throw new PayoutError(`${failures.length} payout transactions failed`, txHashes, ids, { cause: failures[0] });
  }
  return { txHashes, ids };
}
