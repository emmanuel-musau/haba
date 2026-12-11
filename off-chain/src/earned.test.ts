import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { bundledConstants } from "./blueprint.generated.js";
import { earned, nextUnlock, payoutDue, payoutPeriod, reserveRequired, withdrawable } from "./earned.js";

const { cases } = JSON.parse(readFileSync("../on-chain/test-vectors/earned.json", "utf8"));

const schedule = (c: any) => ({
  asset: { total: BigInt(c.total) },
  start: BigInt(c.start),
  end: BigInt(c.end),
  step: BigInt(c.step),
  pausedAt: c.paused_at === null ? null : BigInt(c.paused_at),
  pausedFor: BigInt(c.paused_for),
  paidPeriods: BigInt(c.paid_periods),
});

describe.runIf(bundledConstants !== null)("earned", () => {
  it.each(cases)("matches the contract: $name", (c: any) => {
    const d = schedule(c);
    const t = BigInt(c.t);
    expect({
      earned: earned(d, t),
      withdrawable: withdrawable(d, t),
      payout_period: payoutPeriod(d, t),
      payout_due: payoutDue(d, t),
      reserve_required: reserveRequired(d),
    }).toEqual({
      earned: BigInt(c.earned),
      withdrawable: BigInt(c.withdrawable),
      payout_period: BigInt(c.payout_period),
      payout_due: c.payout_due,
      reserve_required: BigInt(c.reserve_required),
    });
  });

  it("finds the next unlock", () => {
    const d = schedule({ ...cases[3], paused_at: null, paused_for: 0, paid_periods: 0 });
    const step = d.step;
    expect(nextUnlock(d, d.start - 1n)).toBe(d.start + step);
    expect(nextUnlock(d, d.start + step)).toBe(d.start + 2n * step);
    expect(nextUnlock({ ...d, pausedFor: 5n }, d.start + step - 1n)).toBe(d.start + step + 5n);
    expect(nextUnlock(d, d.end)).toBeNull();
    expect(nextUnlock({ ...d, pausedAt: d.start }, d.start)).toBeNull();
  });
});
