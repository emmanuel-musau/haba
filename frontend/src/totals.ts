import { earned, type PaymentStreamDatum, unitOf, vested } from "haba-off-chain";

type Asset = { policy: string; name: string };

/** The totals row of one asset: accrued, paid, payable now and remaining in escrow over its streams. */
export type Totals = { asset: Asset; streams: number; accrued: bigint; paid: bigint; payableNow: bigint; remaining: bigint };

/** One totals row per asset the streams carry, at `now`, in the order each asset first appears. */
export function totalsByAsset(datums: PaymentStreamDatum[], now: bigint): Totals[] {
  const rows = new Map<string, Totals>();
  for (const d of datums) {
    const { unit } = unitOf(d.asset);
    const row = rows.get(unit) ?? { asset: { policy: d.asset.policy, name: d.asset.name }, streams: 0, accrued: 0n, paid: 0n, payableNow: 0n, remaining: 0n };
    row.streams += 1;
    row.accrued += earned(d, now);
    row.paid += d.paid;
    row.payableNow += vested(d, now) - d.paid;
    row.remaining += d.asset.total - d.paid;
    rows.set(unit, row);
  }
  return [...rows.values()];
}
