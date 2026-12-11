import { pubKeyAddress, scriptAddress, serializeAddressObj, serializeRewardAddress } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { bundledBlueprint } from "./blueprint.generated.js";
import {
  decodePaymentStreamDatum,
  encodePaymentStreamDatum,
  feeConfigFromData,
  feeConfigToData,
  mintRedeemerFromData,
  mintRedeemerToData,
  spendRedeemerFromData,
  spendRedeemerToData,
  PaymentStreamDatum,
  paymentStreamDatumToData,
} from "./datum.js";

const definitions: Record<string, any> = (bundledBlueprint as any)?.definitions ?? {};

function matches(json: any, ref: string): boolean {
  const schema = definitions[ref.replace("#/definitions/", "").replaceAll("~1", "/")];
  if (!schema) throw new Error(`No blueprint definition ${ref}`);
  if (schema.dataType === "integer") return json.int !== undefined;
  if (schema.dataType === "bytes") return typeof json.bytes === "string";
  if (schema.anyOf?.length === 1 && schema.anyOf[0].dataType === "bytes") return typeof json.bytes === "string";
  const variant = schema.anyOf?.find((v: any) => v.index === json.constructor);
  return (
    !!variant &&
    variant.fields.length === json.fields.length &&
    variant.fields.every((f: any, i: number) => matches(json.fields[i], f.$ref))
  );
}

const hash = (byte: string) => byte.repeat(28);
const payee = serializeAddressObj(pubKeyAddress(hash("11"), hash("22")), 0);
const refundTo = serializeAddressObj(scriptAddress(hash("33"), hash("44"), true), 0);

const datum: PaymentStreamDatum = {
  payer: { type: "key", hash: hash("55") },
  refundTo,
  payee,
  guardian: { type: "script", hash: hash("66") },
  asset: { policy: hash("77"), name: "74555344", total: 2n ** 63n - 1n },
  start: 1_796_000_000_000n,
  end: 1_827_536_000_000n,
  payPeriod: 2_628_000_000n,
  pausedAt: 1_800_000_000_000n,
  pausedFor: 0n,
  paidPeriods: 1n,
  paid: 1_000n,
  kind: { type: "continuous" },
};

describe.runIf(bundledBlueprint !== null)("datum codecs", () => {
  it("round-trips a payment stream datum that matches the blueprint", () => {
    expect(matches(paymentStreamDatumToData(datum), "haba/types/PaymentStreamDatum")).toBe(true);
    expect(decodePaymentStreamDatum(encodePaymentStreamDatum(datum), 0)).toEqual(datum);
    const ada = { ...datum, guardian: null, pausedAt: null, asset: { policy: "", name: "", total: 1n } };
    expect(decodePaymentStreamDatum(encodePaymentStreamDatum(ada), 0)).toEqual(ada);
    for (const clockedInAt of [null, 1_800_000_600_000n]) {
      const clocked = { ...datum, kind: { type: "clocked", workMs: 144_000_000n, clockedInAt } } as const;
      expect(matches(paymentStreamDatumToData(clocked), "haba/types/PaymentStreamDatum")).toBe(true);
      expect(decodePaymentStreamDatum(encodePaymentStreamDatum(clocked), 0)).toEqual(clocked);
    }
    const pointer = "addr_test1gqg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygpqgpsclpdq6";
    for (const wrong of [serializeRewardAddress(hash("22"), false, 0), pointer]) {
      expect(() => encodePaymentStreamDatum({ ...datum, payee: wrong })).toThrow();
    }
  });

  it("round-trips the redeemers", () => {
    for (const r of ["Pause", "Resume", "TopUp", "Cancel", "Payout", "ClockIn", "ClockOut"] as const) {
      expect(matches(spendRedeemerToData(r), "haba/types/SpendRedeemer")).toBe(true);
      expect(spendRedeemerFromData(spendRedeemerToData(r))).toBe(r);
    }
    const create = { type: "Create", seed: { txHash: "ab".repeat(32), outputIndex: 3 } } as const;
    for (const r of [create, { type: "Close" } as const]) {
      expect(matches(mintRedeemerToData(r), "haba/types/MintRedeemer")).toBe(true);
      expect(mintRedeemerFromData(mintRedeemerToData(r))).toEqual(r);
    }
  });

  it("round-trips a fee config", () => {
    const config = { feeBps: 50n, treasury: payee };
    const data: any = feeConfigToData(config);
    expect(data.constructor).toBe(0);
    expect(matches(data.fields[0], "Int") && matches(data.fields[1], "cardano/address/Address")).toBe(true);
    expect(feeConfigFromData(data, 0)).toEqual(config);
  });
});
