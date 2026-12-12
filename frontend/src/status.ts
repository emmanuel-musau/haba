import { earned, nextVestingDate, type PaymentStreamDatum } from "haba-off-chain";

import { copy } from "./copy";
import { formatDate, formatDateTime } from "./format";

export type Status = keyof typeof copy.status;

/** The status a stream shows at `now` (app-design.md, States). */
export function statusOf(d: PaymentStreamDatum, now: bigint): Exclude<Status, "cancelled"> {
  if (d.pausedAt !== null) return "paused";
  if (now < d.start) return "scheduled";
  if (earned(d, now) >= d.asset.total) return "ended";
  if (d.kind.type === "clocked") return d.kind.clockedInAt !== null ? "clockedIn" : "clockedOut";
  return "active";
}

/** When a stream next vests at `now`, or how it pays when it has no single next date. */
export function nextVestingText(d: PaymentStreamDatum, status: Status, now: bigint): string {
  if (status === "paused") return copy.outgoing.pausedSince(formatDate(d.pausedAt!));
  if (status === "ended") return copy.outgoing.donePaid(formatDate(d.end + d.pausedFor));
  if (d.payPeriod === 1000n || d.kind.type === "clocked") return copy.outgoing.asAccrued;
  const next = nextVestingDate(d, now);
  return next === null ? "" : formatDateTime(next);
}
