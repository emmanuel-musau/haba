import type { PaymentStreamDatum } from "haba-off-chain";
import { describe, expect, it } from "vitest";

import { statusOf } from "./status";

const H = 3_600_000n;

const hourly = (over: Partial<PaymentStreamDatum>): PaymentStreamDatum => ({
  payer: { type: "key", hash: "00" },
  refundTo: "",
  payee: "",
  guardian: null,
  asset: { policy: "", name: "", total: 100n },
  start: 0n,
  end: 1_000n * H,
  payPeriod: 1000n,
  pausedAt: 0n,
  pausedFor: 0n,
  paidPeriods: 0n,
  paid: 0n,
  kind: { type: "clocked", workMs: 100n * H, clockedInAt: null },
  ...over,
});

describe("statusOf an hourly stream", () => {
  it("is clocked out, not paused, while no session is open, and again once a session passes 24 hours", () => {
    expect(statusOf(hourly({ start: 10n }), 5n)).toBe("scheduled");
    expect(statusOf(hourly({}), H)).toBe("clockedOut");
    const open = hourly({ pausedAt: null, pausedFor: H, kind: { type: "clocked", workMs: 100n * H, clockedInAt: H } });
    expect(statusOf(open, 2n * H)).toBe("clockedIn");
    expect(statusOf(open, 25n * H)).toBe("clockedOut");
    expect(statusOf(hourly({}), 1_000n * H)).toBe("ended");
  });
});
