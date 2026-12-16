import { Signer, TxPart, UTxO } from "@meshsdk/core";

import type { PaymentStreamDatum, SpendRedeemer } from "./datum.js";
import { constant, earned, reserveRequired, sessionEnd, vested } from "./earned.js";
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
  spendEscrow,
  unitOf,
} from "./escrow.js";
import { authorization, type Authorizer, type Chain, send, validityBounds } from "./tx.js";

export type ControlOptions = {
  /** The published payment stream versions the escrow may be under. */
  versions: ScriptVersion[];
  /** Width of the validity range, at most `max_validity_ms` (D7). */
  validForMs?: number;
  /** The script credential authorising the action, in place of the wallet's key. */
  authorizer?: Authorizer;
  /** Signers besides the wallet, such as the other keys of a native multisig. */
  cosigners?: Signer[];
};

/** Clock in and clock out lose the payee at most the range's width (D29), so they default to two minutes. */
export const CLOCK_VALID_FOR_MS = 120_000;

type Bounds = { lower: bigint; upper: bigint };

const at = (t: bigint) => new Date(Number(t)).toISOString();

/** Spends `utxo` with `redeemer`, authorised by the wallet's key or `authorizer`, with the outputs `outputs` makes from the escrow and bounds. */
async function act(
  chain: Chain,
  utxo: UTxO,
  redeemer: SpendRedeemer,
  { versions, validForMs, authorizer, cosigners }: ControlOptions,
  outputs: (escrow: Escrow, bounds: Bounds) => TxPart[],
): Promise<string> {
  const address = await chain.wallet.getChangeAddress();
  const escrow = readEscrow(utxo, networkIdOf(address));
  if (!escrow) throw new Error("Not a payment stream escrow");
  const { lower, upper, part } = await validityBounds(chain, validForMs);
  return send(
    chain,
    [spendEscrow(escrow, versions, redeemer), ...outputs(escrow, { lower, upper }), await authorization(chain, authorizer), part],
    cosigners,
  );
}

/** The escrow unchanged but for its datum. */
const unchanged = ({ utxo, scriptHash, id }: Escrow, datum: PaymentStreamDatum) =>
  escrowOutput(utxo.output.address, scriptHash, id, datum, lovelaceOf(utxo));

/** A clocked payment stream's open session ended at `t`, or where it stopped counting. */
function clockedOut(d: PaymentStreamDatum, t: bigint): PaymentStreamDatum {
  if (d.kind.type !== "clocked" || d.kind.clockedInAt === null || d.pausedAt !== null) {
    throw new Error("The payee is not clocked in");
  }
  if (t < d.kind.clockedInAt) throw new Error(`The payee can clock out from ${at(d.kind.clockedInAt)}`);
  const next = { ...d, pausedAt: sessionEnd(d, d.kind.clockedInAt, t), kind: { ...d.kind, clockedInAt: null } };
  if (earned(next, t) < d.paid) throw new Error("Clocking out now would leave earned below paid");
  return next;
}

/** Pauses a payment stream at the upper bound, signed by the payer or guardian; a clocked one clocks its payee out. */
export const pause = (chain: Chain, utxo: UTxO, opts: ControlOptions) =>
  act(chain, utxo, "Pause", opts, (escrow, { upper }) => {
    const d = escrow.datum;
    if (d.kind.type === "clocked") return [unchanged(escrow, clockedOut(d, upper))];
    if (d.pausedAt !== null) throw new Error("The payment stream is already paused");
    return [unchanged(escrow, { ...d, pausedAt: upper })];
  });

/** Resumes a paused continuous payment stream at the lower bound, signed by the payer or guardian. */
export const resume = (chain: Chain, utxo: UTxO, opts: ControlOptions) =>
  act(chain, utxo, "Resume", opts, (escrow, { lower }) => {
    const d = escrow.datum;
    if (d.kind.type !== "continuous") throw new Error("A clocked payment stream resumes when its payee clocks in");
    if (d.pausedAt === null) throw new Error("The payment stream is not paused");
    if (lower < d.pausedAt) throw new Error(`The payment stream can resume from ${at(d.pausedAt)}`);
    const since = d.pausedAt > d.start + d.pausedFor ? d.pausedAt : d.start + d.pausedFor;
    const gap = lower > since ? lower - since : 0n;
    return [unchanged(escrow, { ...d, pausedAt: null, pausedFor: d.pausedFor + gap })];
  });

/**
 * Adds `add` of the asset and moves the end to `end`, signed by the payer; the payer's wallet funds the asset
 * and any reserve the longer payment stream needs.
 */
export const topUp = (chain: Chain, utxo: UTxO, change: { add: bigint; end?: bigint }, opts: ControlOptions) =>
  act(chain, utxo, "TopUp", opts, (escrow, { lower, upper }) => {
    const d = escrow.datum;
    if (d.kind.type !== "continuous") throw new Error("A clocked payment stream cannot be topped up");
    const next = { ...d, asset: { ...d.asset, total: d.asset.total + change.add }, end: change.end ?? d.end };
    if (change.add < 0n || next.end < d.end) throw new Error("A top up only adds funds and moves the end later");
    for (const t of [lower, upper]) {
      if (earned(next, t) < earned(d, t) || vested(next, t) < vested(d, t)) {
        throw new Error("This top up would lower what the payee has earned");
      }
    }
    const { isAda } = unitOf(d.asset);
    const held = lovelaceOf(escrow.utxo) + (isAda ? change.add : 0n);
    const needed = reserveRequired(next) + (isAda ? next.asset.total - next.paid : 0n);
    return [escrowOutput(escrow.utxo.output.address, escrow.scriptHash, escrow.id, next, held > needed ? held : needed)];
  });

/**
 * Cancels a payment stream, signed by the payer, guardian or payee: pays everything earned by the upper bound
 * to the payee, returns the rest and the reserve to `refund_to`, and burns the ID.
 */
export const cancel = (chain: Chain, utxo: UTxO, opts: ControlOptions) =>
  act(chain, utxo, "Cancel", opts, (escrow, { upper }) => {
    const { datum: d, id, utxo: u, scriptHash } = escrow;
    const owed = earned(d, upper) - d.paid;
    const payee = payeeOutput(d, id, owed);
    return [
      ...payee.outputs,
      refundOutput(d, id, lovelaceOf(u) - payee.lovelace, d.asset.total - d.paid - owed),
      burn(opts.versions, scriptHash, [id]),
    ];
  });

/** Clocks the payee in at the upper bound, signed by the payee (D29). */
export const clockIn = (chain: Chain, utxo: UTxO, { validForMs = CLOCK_VALID_FOR_MS, ...opts }: ControlOptions) =>
  act(chain, utxo, "ClockIn", { ...opts, validForMs }, (escrow, { lower, upper }) => {
    const d = escrow.datum;
    if (d.kind.type !== "clocked") throw new Error("Only a clocked payment stream has clock in");
    const { clockedInAt } = d.kind;
    let stopped: bigint;
    if (d.pausedAt !== null && clockedInAt === null) stopped = d.pausedAt;
    else if (d.pausedAt === null && clockedInAt !== null && lower >= clockedInAt + constant("max_session_ms")) {
      stopped = sessionEnd(d, clockedInAt, lower);
    } else throw new Error("The payee is already clocked in");
    if (lower < d.start || upper >= d.end) throw new Error(`Clock in is open from ${at(d.start)} to ${at(d.end)}`);
    if (upper < stopped) throw new Error(`The payee can clock in from ${at(stopped)}`);
    return [
      unchanged(escrow, {
        ...d,
        pausedAt: null,
        pausedFor: d.pausedFor + upper - stopped,
        kind: { ...d.kind, clockedInAt: upper },
      }),
    ];
  });

/** Clocks the payee out at the lower bound, signed by the payee (D29). */
export const clockOut = (chain: Chain, utxo: UTxO, { validForMs = CLOCK_VALID_FOR_MS, ...opts }: ControlOptions) =>
  act(chain, utxo, "ClockOut", { ...opts, validForMs }, (escrow, { lower }) => [unchanged(escrow, clockedOut(escrow.datum, lower))]);
