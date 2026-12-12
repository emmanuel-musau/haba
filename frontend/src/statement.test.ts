import type { PaymentStreamDatum, StreamEvent } from "haba-off-chain";
import { describe, expect, it } from "vitest";

import { nextVesting, statementCsv } from "./statement";

const datum: PaymentStreamDatum = {
  payer: { type: "key", hash: "00" },
  refundTo: "",
  payee: "",
  guardian: { type: "key", hash: "00" },
  asset: { policy: "", name: "", total: 12_000_000n },
  start: 0n,
  end: 12_000n,
  payPeriod: 1_000_000n,
  pausedAt: null,
  pausedFor: 0n,
  paidPeriods: 0n,
  paid: 0n,
  kind: { type: "continuous" },
};

describe("nextVesting", () => {
  it("gives the next period's amount and how far through it the stream is", () => {
    const d = { ...datum, end: 12_000_000n };
    expect(nextVesting(d, 2_500_000n)).toMatchObject({
      amount: "1.00 ADA",
      pct: "50%",
      period: 3,
      periods: 12,
    });
  });
});

describe("statementCsv", () => {
  it("writes one row per history event with a running paid total", () => {
    const events: StreamEvent[] = [
      { txHash: "aa", time: 0, action: "Create", received: 0n, datum, submittedBy: null },
      {
        txHash: "bb",
        time: 86_400_000,
        action: "Payout",
        received: 1_500_000n,
        datum: { ...datum, paid: 1_500_000n },
        submittedBy: null,
      },
      {
        txHash: "cc",
        time: 172_800_000,
        action: "Cancel",
        received: 500_000n,
        datum: null,
        submittedBy: null,
      },
    ];
    expect(statementCsv(events, 6).split("\n")).toEqual([
      "date,action,received,paid_to_date,transaction",
      "1970-01-01T00:00:00.000Z,Create,0.000000,0.000000,aa",
      "1970-01-02T00:00:00.000Z,Payout,1.500000,1.500000,bb",
      "1970-01-03T00:00:00.000Z,Cancel,0.500000,2.000000,cc",
      "",
    ]);
  });
});
