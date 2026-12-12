import {
  accrualTime,
  nextVestingDate,
  type PaymentStreamDatum,
  type StreamEvent,
  vested,
} from "haba-off-chain";

import { copy } from "./copy";
import { formatAmount, formatAsset, formatDateTime } from "./format";

/** What vests next on a scheduled stream at `now` and how far through its period it is, or null when nothing more vests on a date. */
export function nextVesting(d: PaymentStreamDatum, now: bigint) {
  const next = nextVestingDate(d, now);
  if (next === null || d.payPeriod === 1000n) return null;
  const a = accrualTime(d, now);
  return {
    amount: formatAsset(vested(d, next) - vested(d, now), d.asset),
    date: formatDateTime(next),
    pct: `${Number(((a % d.payPeriod) * 100n) / d.payPeriod)}%`,
    period: Number(a / d.payPeriod) + 1,
    periods: Number((d.end - d.start + d.payPeriod - 1n) / d.payPeriod),
  };
}

const columns = [
  "date",
  "action",
  "received",
  "paid_to_date",
  "transaction",
] as const;

/** The stream's history as a statement CSV, one row per transaction. */
export function statementCsv(events: StreamEvent[], decimals: number): string {
  const plain = (q: bigint) =>
    formatAmount(q, decimals, decimals).replaceAll(",", "");
  let paid = 0n;
  const rows = events.map((e) => [
    new Date(e.time).toISOString(),
    e.action,
    plain(e.received),
    plain((paid += e.received)),
    e.txHash,
  ]);
  return [columns, ...rows].map((r) => r.join(",")).join("\n") + "\n";
}
