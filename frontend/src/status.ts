import { earned, type PaymentStreamDatum } from "haba-off-chain";

import { copy } from "./copy";

export type Status = keyof typeof copy.status;

/** The status a stream shows at `now` (app-design.md, States). */
export function statusOf(d: PaymentStreamDatum, now: bigint): Exclude<Status, "cancelled"> {
  if (d.pausedAt !== null) return "paused";
  if (now < d.start) return "scheduled";
  if (earned(d, now) >= d.asset.total) return "ended";
  if (d.kind.type === "clocked") return d.kind.clockedInAt !== null ? "clockedIn" : "clockedOut";
  return "active";
}
