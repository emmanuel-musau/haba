import { type NetworkInput, networkConfig, slotToBeginUnixTime, unixTimeToEnclosingSlot } from "@meshsdk/core";

import { bundledConstants } from "./blueprint.generated.js";
import type { PaymentStreamDatum } from "./datum.js";

type Schedule = Pick<
  PaymentStreamDatum,
  "start" | "end" | "payPeriod" | "pausedAt" | "pausedFor" | "paidPeriods" | "paid" | "kind"
> & {
  asset: { total: bigint };
};

/** A protocol constant from `blueprint/constants.json`, which the on-chain build writes from `constants.ak`. */
export const constant = (name: string): bigint => {
  const value = bundledConstants?.[name];
  if (value === undefined) throw new Error(`Constant ${name} missing: run the on-chain build`);
  return BigInt(value);
};

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

const vestedQuantity = (total: bigint, length: bigint, now: bigint): bigint =>
  now <= 0n ? 0n : now >= length ? total : (total * now) / length;

const payoutInterval = (d: Schedule) => max(d.payPeriod, constant("min_payout_interval_ms"));

const budget = (d: Schedule) => (d.kind.type === "clocked" ? d.kind.workMs : d.end - d.start);

/** When a session clocked in at `clockedInAt` stops counting, as of `t`. */
export const sessionEnd = (d: Schedule, clockedInAt: bigint, t: bigint): bigint =>
  min(t, min(clockedInAt + constant("max_session_ms"), d.end));

/** A clocked payment stream whose window has closed by `t`. */
export const windowClosed = (d: Schedule, t: bigint): boolean => d.kind.type === "clocked" && t >= d.end;

/** Milliseconds the payment stream has earned for by `t`, excluding pauses, within `[0, budget]`. */
export function accrualTime(d: Schedule, t: bigint): bigint {
  const now =
    d.pausedAt !== null
      ? min(t, d.pausedAt)
      : d.kind.type === "clocked" && d.kind.clockedInAt !== null
        ? sessionEnd(d, d.kind.clockedInAt, t)
        : t;
  return min(max(now - d.start - d.pausedFor, 0n), budget(d));
}

/** Pay earned by `t`, rising every millisecond. */
export const earned = (d: Schedule, t: bigint): bigint => vestedQuantity(d.asset.total, budget(d), accrualTime(d, t));

/** Pay vested by `t`, rising once per `payPeriod`; a clocked payment stream vests what it earns. */
export function vested(d: Schedule, t: bigint): bigint {
  if (d.kind.type === "clocked") return earned(d, t);
  const length = d.end - d.start;
  const a = accrualTime(d, t);
  return vestedQuantity(d.asset.total, length, a >= length ? length : a - (a % d.payPeriod));
}

/** Time of the next pay period boundary after `t`, or null while paused, once everything has vested, or for a clocked payment stream, which vests as it earns. */
export function nextVestingDate(d: Schedule, t: bigint): bigint | null {
  if (d.kind.type === "clocked") return null;
  const length = d.end - d.start;
  const a = accrualTime(d, t);
  if (d.pausedAt !== null || a >= length) return null;
  return d.start + d.pausedFor + min((a / d.payPeriod + 1n) * d.payPeriod, length);
}

/** Whole payout intervals by `t`: of accrual time, or of real time within a clocked payment stream's window. */
export const payoutPeriod = (d: Schedule, t: bigint): bigint =>
  (d.kind.type === "clocked" ? max(0n, min(t, d.end) - d.start) : accrualTime(d, t)) / payoutInterval(d);

/** A payout may run at `t`: a payout interval has passed since the last one with pay vested since, everything has vested, or a clocked payment stream's window has closed. */
export const payoutDue = (d: Schedule, t: bigint): boolean =>
  accrualTime(d, t) >= budget(d) ||
  windowClosed(d, t) ||
  (payoutPeriod(d, t) > d.paidPeriods && vested(d, t) > d.paid);

/** Lovelace the escrow holds beyond any streamed ADA to fund its remaining payouts. */
export function reserveRequired(d: Schedule): bigint {
  const payouts = (d.end - d.start) / payoutInterval(d) + 1n - d.paidPeriods;
  return (
    constant("min_reserve") +
    payouts * (constant("max_output_lovelace") + constant("agent_fee_lovelace"))
  );
}

/** A schedule that vests once per epoch of `network` for `epochs` epochs, from the first epoch boundary after `now`. */
export function epochSchedule(network: NetworkInput, now: bigint, epochs: bigint) {
  if (epochs < 1n) throw new Error("An epoch payment stream runs for at least one epoch");
  const clock = networkConfig(network).slotConfig;
  const epochSlots = BigInt(clock.epochLength);
  const slotsIn = BigInt(unixTimeToEnclosingSlot(Number(now), clock) - clock.zeroSlot);
  const boundary = clock.zeroSlot + Number((slotsIn / epochSlots + 1n) * epochSlots);
  const start = BigInt(slotToBeginUnixTime(boundary, clock));
  const payPeriod = epochSlots * BigInt(clock.slotLength);
  return { start, end: start + epochs * payPeriod, payPeriod };
}
