import { type PaymentStreamDatum, unitOf } from "haba-off-chain";

import { splitOf } from "./status";

type Asset = { policy: string; name: string };

/** The totals row of one asset: accrued this period, vested and not yet paid, paid to date and remaining in escrow over its streams. */
export type Totals = { asset: Asset; streams: number; accrued: bigint; vested: bigint; paid: bigint; remaining: bigint };

/** One totals row per asset the streams carry, at `now`, in the order each asset first appears. */
export function totalsByAsset(datums: PaymentStreamDatum[], now: bigint): Totals[] {
  const rows = new Map<string, Totals>();
  for (const d of datums) {
    const { unit } = unitOf(d.asset);
    const row = rows.get(unit) ?? { asset: { policy: d.asset.policy, name: d.asset.name }, streams: 0, accrued: 0n, vested: 0n, paid: 0n, remaining: 0n };
    row.streams += 1;
    const split = splitOf(d, now);
    row.accrued += split.accrued;
    row.vested += split.vested;
    row.paid += split.paid;
    row.remaining += d.asset.total - d.paid;
    rows.set(unit, row);
  }
  return [...rows.values()];
}
