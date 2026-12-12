import { minCoin, scriptAddress, serializeAddressObj } from "@meshsdk/core";
import { expect, it } from "vitest";

import { constant } from "./earned.js";
import { escrowOutput, payeeOutput } from "./escrow.js";
import { UTXO_COST_CEILING, WIDEST_ID, widestDatum } from "./widest.fixture.js";

it("funds the widest escrow and payee output at the highest UTxO cost the constitution allows", () => {
  const base = (payment: string, stake: string) => serializeAddressObj(scriptAddress(payment.repeat(28), stake.repeat(28), true), 0);
  const datum = widestDatum(base("aa", "bb"), base("cc", "dd"), "33".repeat(28));
  const atCeiling = { coinsPerUtxoSize: UTXO_COST_CEILING };
  const escrow = escrowOutput(base("44", "55"), "66".repeat(28), WIDEST_ID, datum, 1n);
  const [payee] = payeeOutput(datum, WIDEST_ID, datum.asset.total - datum.paid).outputs;

  expect(minCoin(escrow, atCeiling)).toBeLessThanOrEqual(constant("min_reserve"));
  expect(minCoin(payee!, atCeiling)).toBeLessThanOrEqual(constant("max_output_lovelace"));
});
