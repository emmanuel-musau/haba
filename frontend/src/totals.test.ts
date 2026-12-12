import type { PaymentStreamDatum } from "haba-off-chain";
import { describe, expect, it } from "vitest";

import { totalsByAsset } from "./totals";

const tusdcx = { policy: "ea240aaf43e2ee13cae5a2b343761451a33b4fa92c2676dd20b6d8b9", name: "745553444378" };
const ada = { policy: "", name: "" };

const stream = (over: Partial<PaymentStreamDatum>): PaymentStreamDatum => ({
  payer: { type: "key", hash: "00" },
  refundTo: "",
  payee: "",
  guardian: { type: "key", hash: "00" },
  asset: { ...tusdcx, total: 1_200n },
  start: 0n,
  end: 1_200n,
  payPeriod: 100n,
  pausedAt: null,
  pausedFor: 0n,
  paidPeriods: 0n,
  paid: 0n,
  kind: { type: "continuous" },
  ...over,
});

describe("totalsByAsset", () => {
  it("sums accrued this period, vested and not yet paid, paid and remaining in escrow per asset", () => {
    const totals = totalsByAsset(
      [
        stream({ paid: 300n, paidPeriods: 3n }),
        stream({ ...{ asset: { ...ada, total: 600n } }, end: 600n }),
        stream({ pausedAt: 250n }),
      ],
      450n,
    );
    expect(totals).toEqual([
      { asset: tusdcx, streams: 2, accrued: 450n - 400n + (250n - 200n), vested: 400n - 300n + 200n, paid: 300n, remaining: 900n + 1_200n },
      { asset: ada, streams: 1, accrued: 450n - 400n, vested: 400n, paid: 0n, remaining: 600n },
    ]);
  });
});
