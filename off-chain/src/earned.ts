import { type NetworkInput, networkConfig, slotToBeginUnixTime, unixTimeToEnclosingSlot } from "@meshsdk/core";

import { bundledConstants } from "./blueprint.generated.js";
import type { PaymentStreamDatum } from "./datum.js";

type Schedule = Pick<PaymentStreamDatum, "start" | "end" | "payPeriod" | "pausedAt" | "pausedFor" | "paidPeriods"> & {
  asset: { total: bigint };
};

const constant = (name: string): bigint => {
  const value = bundledConstants?.[name];
  if (value === undefined) throw new Error(`Constant ${name} missing: run the on-chain build`);
  return BigInt(value);
};

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

const vestedQuantity = (total: bigint, length: bigint, now: bigint): bigint =>
  now <= 0n ? 0n : now >= length ? total : (total * now) / length;

const payoutInterval = (d: Schedule) => max(d.payPeriod, constant("min_payout_interval_ms"));

/** Milliseconds the payment stream has run by `t`, excluding pauses, within `[0, end - start]`. */
export function accrualTime(d: Schedule, t: bigint): bigint {
  const now = d.pausedAt === null ? t : min(t, d.pausedAt);
  return min(max(now - d.start - d.pausedFor, 0n), d.end - d.start);
}

/** Pay earned by `t`, rising every millisecond. */
export const earned = (d: Schedule, t: bigint): bigint =>
  vestedQuantity(d.asset.total, d.end - d.start, accrualTime(d, t));

/** Pay vested by `t`, rising once per `payPeriod`. */
export function vested(d: Schedule, t: bigint): bigint {
  const length = d.end - d.start;
  const a = accrualTime(d, t);
  return vestedQuantity(d.asset.total, length, a >= length ? length : a - (a % d.payPeriod));
}

/** Time of the next pay period boundary after `t`, or null while paused or once everything has vested. */
export function nextVestingDate(d: Schedule, t: bigint): bigint | null {
  const length = d.end - d.start;
  const a = accrualTime(d, t);
  if (d.pausedAt !== null || a >= length) return null;
  return d.start + d.pausedFor + min((a / d.payPeriod + 1n) * d.payPeriod, length);
}

/** Whole payout intervals the payment stream has run by `t`. */
export const payoutPeriod = (d: Schedule, t: bigint): bigint => accrualTime(d, t) / payoutInterval(d);

/** A payout may run at `t`: a payout interval has passed since the last one, or everything has vested. */
export const payoutDue = (d: Schedule, t: bigint): boolean =>
  accrualTime(d, t) >= d.end - d.start || payoutPeriod(d, t) > d.paidPeriods;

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
