import { readFileSync } from "node:fs";

import { customNetwork } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { bundledConstants } from "./blueprint.generated.js";
import { earned, epochSchedule, nextVestingDate, payoutDue, payoutPeriod, reserveRequired, vested } from "./earned.js";

const { cases } = JSON.parse(readFileSync("../on-chain/test-vectors/earned.json", "utf8"));

const schedule = (c: any) => ({
  asset: { total: BigInt(c.total) },
  start: BigInt(c.start),
  end: BigInt(c.end),
  payPeriod: BigInt(c.pay_period),
  pausedAt: c.paused_at === null ? null : BigInt(c.paused_at),
  pausedFor: BigInt(c.paused_for),
  paidPeriods: BigInt(c.paid_periods),
  paid: 0n,
  kind: c.kind
    ? {
        type: "clocked" as const,
        workMs: BigInt(c.kind.work_ms),
        clockedInAt: c.kind.clocked_in_at === null ? null : BigInt(c.kind.clocked_in_at),
      }
    : { type: "continuous" as const },
});

describe.runIf(bundledConstants !== null)("earned", () => {
  it.each(cases)("matches the contract: $name", (c: any) => {
    const d = schedule(c);
    const t = BigInt(c.t);
    expect({
      earned: earned(d, t),
      vested: vested(d, t),
      payout_period: payoutPeriod(d, t),
      payout_due: payoutDue(d, t),
      reserve_required: reserveRequired(d),
    }).toEqual({
      earned: BigInt(c.earned),
      vested: BigInt(c.vested),
      payout_period: BigInt(c.payout_period),
      payout_due: c.payout_due,
      reserve_required: BigInt(c.reserve_required),
    });
  });

  it("finds the next vesting date", () => {
    const d = schedule({ ...cases[3], paused_at: null, paused_for: 0, paid_periods: 0 });
    const payPeriod = d.payPeriod;
    expect(nextVestingDate(d, d.start - 1n)).toBe(d.start + payPeriod);
    expect(nextVestingDate(d, d.start + payPeriod)).toBe(d.start + 2n * payPeriod);
    expect(nextVestingDate({ ...d, pausedFor: 5n }, d.start + payPeriod - 1n)).toBe(d.start + payPeriod + 5n);
    expect(nextVestingDate(d, d.end)).toBeNull();
    expect(nextVestingDate({ ...d, pausedAt: d.start }, d.start)).toBeNull();
  });
});

describe("epochSchedule", () => {
  it("starts at the next preprod epoch boundary", () => {
    // Koios epoch_info: preprod epoch 330 starts at 1796601600 s.
    expect(epochSchedule("preprod", 1_796_601_599_999n, 2n)).toEqual({
      start: 1_796_601_600_000n,
      end: 1_797_465_600_000n,
      payPeriod: 432_000_000n,
    });
  });

  it("follows a devnet's own epoch length", () => {
    const devnet = customNetwork({ systemStart: 1_796_992_844_000, slotLengthMs: 1000, epochLength: 600 });
    expect(epochSchedule(devnet, 1_797_001_244_005n, 1n)).toEqual({
      start: 1_797_001_844_000n,
      end: 1_797_002_444_000n,
      payPeriod: 600_000n,
    });
  });
});
