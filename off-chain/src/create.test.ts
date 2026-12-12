import { readFileSync } from "node:fs";

import { pubKeyAddress, scriptAddress, serializeAddressObj } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { namesScript, paymentStreamId, streamDatum } from "./create.js";

const { cases } = JSON.parse(readFileSync("../on-chain/test-vectors/payment-stream-id.json", "utf8"));

describe("paymentStreamId", () => {
  it.each(cases)("matches the contract for index $i", (c: any) => {
    expect(paymentStreamId({ txHash: c.seed.tx_hash, outputIndex: c.seed.output_index }, c.i)).toBe(c.id);
  });
});

describe("namesScript", () => {
  const script = "11".repeat(28);
  const key = "33".repeat(28);
  const wallet = serializeAddressObj(pubKeyAddress(key), 0);
  const row = { payee: serializeAddressObj(pubKeyAddress("77".repeat(28)), 0), total: 1n, start: 0n, end: 2n, payPeriod: 1n };
  const datum = (r: Partial<typeof row> & { guardian?: { type: "script"; hash: string } }) =>
    streamDatum({ ...row, ...r }, { policy: "", name: "" }, { type: "key", hash: key }, wallet);

  it("finds the script as payee or guardian, and nothing in an ordinary payment stream", () => {
    expect(namesScript(datum({}), script)).toBe(false);
    expect(namesScript(datum({ payee: serializeAddressObj(scriptAddress(script), 0) }), script)).toBe(true);
    expect(namesScript(datum({ guardian: { type: "script", hash: script } }), script)).toBe(true);
  });
});
