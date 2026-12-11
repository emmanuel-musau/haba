import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { paymentStreamId } from "./create.js";

const { cases } = JSON.parse(readFileSync("../on-chain/test-vectors/payment-stream-id.json", "utf8"));

describe("paymentStreamId", () => {
  it.each(cases)("matches the contract for index $i", (c: any) => {
    expect(paymentStreamId({ txHash: c.seed.tx_hash, outputIndex: c.seed.output_index }, c.i)).toBe(c.id);
  });
});
