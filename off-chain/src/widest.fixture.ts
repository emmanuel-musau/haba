import type { PaymentStreamDatum } from "./datum.js";

/** The most of one token an output can hold. */
export const MAX_QUANTITY = 2n ** 63n - 1n;

/** The highest `utxoCostPerByte` the constitution allows (guardrail UCPB-02). */
export const UTXO_COST_CEILING = 6500;

/** Asset names at the 32-byte limit, for the streamed asset and for an ID. */
export const WIDEST_NAME = "ff".repeat(32);
export const WIDEST_ID = "ee".repeat(32);

/** A payment stream datum at its widest valid size, for the given payee, `refundTo` and asset policy. */
export const widestDatum = (payee: string, refundTo: string, assetPolicy: string): PaymentStreamDatum => ({
  payer: { type: "script", hash: "11".repeat(28) },
  refundTo,
  payee,
  guardian: { type: "script", hash: "22".repeat(28) },
  asset: { policy: assetPolicy, name: WIDEST_NAME, total: MAX_QUANTITY },
  start: MAX_QUANTITY,
  end: MAX_QUANTITY,
  payPeriod: MAX_QUANTITY,
  pausedAt: null,
  pausedFor: MAX_QUANTITY,
  paidPeriods: MAX_QUANTITY,
  paid: 2n ** 62n,
  kind: { type: "clocked", workMs: MAX_QUANTITY, clockedInAt: MAX_QUANTITY },
});
