import { constant, earned, nextVestingDate, type PaymentStreamDatum, vested, windowClosed } from "haba-off-chain";

import { copy } from "./copy";
import { formatDate, formatDateTime } from "./format";

export type Status = keyof typeof copy.status;

/** The status a stream shows at `now` (app-design.md, States). */
export function statusOf(d: PaymentStreamDatum, now: bigint): Exclude<Status, "cancelled"> {
  if (d.kind.type === "clocked") {
    if (now < d.start) return "scheduled";
    if (earned(d, now) >= d.asset.total || windowClosed(d, now)) return "ended";
    return sessionStart(d, now) !== null ? "clockedIn" : "clockedOut";
  }
  if (d.pausedAt !== null) return "paused";
  if (now < d.start) return "scheduled";
  if (earned(d, now) >= d.asset.total) return "ended";
  return "active";
}

/** When a clocked stream's open session began, or null when none is open or it passed its 24 hours by `now` (D29). */
export function sessionStart(d: PaymentStreamDatum, now: bigint): bigint | null {
  if (d.kind.type !== "clocked" || d.kind.clockedInAt === null || d.pausedAt !== null) return null;
  return now < d.kind.clockedInAt + constant("max_session_ms") ? d.kind.clockedInAt : null;
}

/** When a stream next vests at `now`, or how it pays when it has no single next date. */
export function nextVestingText(d: PaymentStreamDatum, status: Status, now: bigint): string {
  if (status === "paused") return copy.outgoing.pausedSince(formatDate(d.pausedAt!));
  if (status === "ended") return copy.outgoing.donePaid(formatDate(d.end + d.pausedFor));
  if (vestsAsAccrued(d)) return copy.outgoing.asAccrued;
  const next = nextVestingDate(d, now);
  return next === null ? "" : formatDateTime(next);
}

/** Whether a stream vests as it accrues: every second, or hourly. */
export function vestsAsAccrued(d: PaymentStreamDatum): boolean {
  return d.payPeriod === 1000n || d.kind.type === "clocked";
}

/** A stream's earned pay in three parts that add up to it: accrued in the current pay period, vested and not yet paid, and paid to date. */
export type Split = { accrued: bigint; vested: bigint; paid: bigint };

export function splitOf(d: PaymentStreamDatum, now: bigint): Split {
  const v = vested(d, now);
  return { accrued: earned(d, now) - v, vested: v - d.paid, paid: d.paid };
}

/** The part of the split a stream leads with: accrued while a pay period builds, vested when it vests as it accrues or has ended, paid once nothing is left. */
export function leadOf(d: PaymentStreamDatum, status: Status, split: Split): keyof Split {
  if (status === "cancelled" || (status === "ended" && split.vested === 0n)) return "paid";
  if (status === "ended" || vestsAsAccrued(d)) return "vested";
  return "accrued";
}
