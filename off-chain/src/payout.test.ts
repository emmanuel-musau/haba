import { describe, expect, it } from "vitest";

import { bundledConstants } from "./blueprint.generated.js";
import type { PaymentStreamDatum } from "./datum.js";
import { batches, payoutReady } from "./payout.js";

describe("batches", () => {
  it("keeps each version's escrows apart and caps every batch", () => {
    const escrows = ["a1", "b1", "a2", "a3", "b2", "a4", "a5"];
    expect(batches(escrows, (e) => e[0]!, 2)).toEqual([["a1", "a2"], ["a3", "a4"], ["a5"], ["b1", "b2"]]);
  });
});

describe.runIf(bundledConstants !== null)("payoutReady", () => {
  it("waits the payment stream's share of the spread after its payout falls due", () => {
    const dueAt = BigInt(bundledConstants?.min_payout_interval_ms ?? 0);
    const datum = {
      asset: { total: 1_000_000n },
      start: 0n,
      end: 6n * dueAt,
      payPeriod: 1000n,
      pausedAt: null,
      pausedFor: 0n,
      paidPeriods: 0n,
      paid: 0n,
      kind: { type: "continuous" },
    } as PaymentStreamDatum;
    const escrow = { id: (1234).toString(16).padStart(64, "0"), datum };
    expect([dueAt - 1n, dueAt].map((t) => payoutReady(escrow, t, 0n))).toEqual([false, true]);
    expect([dueAt + 1233n, dueAt + 1234n].map((t) => payoutReady(escrow, t, 3_600_000n))).toEqual([false, true]);
  });
});
