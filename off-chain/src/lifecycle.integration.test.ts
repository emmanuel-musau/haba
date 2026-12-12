import { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { cancel, pause, resume } from "./control.js";
import { createStreams } from "./create.js";
import { decodePaymentStreamDatum } from "./datum.js";
import { deployedPayer, devnetReady, freshAddress, txBounds } from "./devnet.fixture.js";
import { constant, earned, vested } from "./earned.js";
import { payout } from "./payout.js";

const wait = (until: bigint) => new Promise((r) => setTimeout(r, Math.max(0, Number(until) - Date.now() + 2000)));

describe.runIf(devnetReady)("a payment stream's life on a Yaci devnet", () => {
  it("creates, pays, pauses, pays only pre-pause pay, resumes and cancels, each split as earned.ts computes it", async () => {
    const { chain, settings, version, payer, tusdcx } = await deployedPayer();
    const { provider } = chain;
    const opts = { versions: [version], validForMs: 240_000 };
    const payee = await freshAddress();
    const interval = constant("min_payout_interval_ms");
    const total = 3_000_000_000n;
    // The second payout interval ends 150 s from now, after the first payout and before the pause.
    const start = BigInt(Date.now()) - 2n * interval + 150_000n;
    const created = await createStreams(
      chain,
      [{ payee, total, start, end: start + 30n * 86_400_000n, payPeriod: 1000n }],
      { asset: tusdcx.asset, settings, version },
    );
    const id = created.ids[0]!;
    const unit = version.scriptHash + id;
    const escrowAddress = (await provider.fetchUTxOs(created.txHash)).find((u) => u.output.amount.some((a) => a.unit === unit))!.output.address;
    const live = async () => {
      const utxo = (await provider.fetchAddressUTxOs(escrowAddress, unit))[0];
      return utxo && { utxo, datum: decodePaymentStreamDatum(utxo.output.plutusData!, 0) };
    };
    const tagged = async (txHash: string) => (await provider.fetchUTxOs(txHash)).filter((u) => u.output.plutusData === "5820" + id);
    const quantity = (u: UTxO, of: string) => BigInt(u.output.amount.find((a) => a.unit === of)?.quantity ?? 0);

    const fresh = (await live())!;
    const first = await payout(chain, [fresh.utxo], opts);
    const firstAt = await txBounds(chain, first.txHashes[0]!);
    const [firstPay] = await tagged(first.txHashes[0]!);
    const afterFirst = (await live())!.datum;
    expect(firstAt.lower).toBeLessThan(start + 2n * interval);
    expect(quantity(firstPay!, tusdcx.unit)).toBe(vested(fresh.datum, firstAt.lower));
    expect([afterFirst.paidPeriods, afterFirst.paid]).toEqual([1n, quantity(firstPay!, tusdcx.unit)]);

    await wait(start + 2n * interval);
    const paused = await pause(chain, (await live())!.utxo, { ...opts, validForMs: 20_000 });
    const pausedDatum = (await live())!.datum;
    expect(pausedDatum.pausedAt).toBe((await txBounds(chain, paused)).upper);

    await wait(pausedDatum.pausedAt!);
    const second = await payout(chain, [(await live())!.utxo], opts);
    const secondAt = await txBounds(chain, second.txHashes[0]!);
    const [secondPay] = await tagged(second.txHashes[0]!);
    const owed = vested(pausedDatum, secondAt.lower) - pausedDatum.paid;
    expect(secondAt.lower).toBeGreaterThan(pausedDatum.pausedAt!);
    expect(quantity(secondPay!, tusdcx.unit)).toBe(owed);
    expect(owed).toBe(vested(pausedDatum, pausedDatum.pausedAt!) - pausedDatum.paid);
    expect(owed).toBeLessThan(vested({ ...pausedDatum, pausedAt: null }, secondAt.lower) - pausedDatum.paid);
    const afterSecond = (await live())!.datum;
    expect([afterSecond.paidPeriods, afterSecond.paid]).toEqual([2n, pausedDatum.paid + owed]);

    const resumed = await resume(chain, (await live())!.utxo, opts);
    const resumedDatum = (await live())!.datum;
    expect(resumedDatum.pausedAt).toBeNull();
    expect(resumedDatum.pausedFor).toBe((await txBounds(chain, resumed)).lower - pausedDatum.pausedAt!);

    const before = (await live())!;
    const cancelled = await cancel(chain, before.utxo, opts);
    const cancelAt = await txBounds(chain, cancelled);
    const [toPayee, refund] = await tagged(cancelled);
    const earnedOwed = earned(resumedDatum, cancelAt.upper) - resumedDatum.paid;
    expect(toPayee!.output.address).toBe(payee);
    expect(quantity(toPayee!, tusdcx.unit)).toBe(earnedOwed);
    expect(refund!.output.address).toBe(payer);
    expect(quantity(refund!, tusdcx.unit)).toBe(total - resumedDatum.paid - earnedOwed);
    expect(quantity(toPayee!, "lovelace") + quantity(refund!, "lovelace")).toBeGreaterThanOrEqual(quantity(before.utxo, "lovelace"));
    expect(await live()).toBeUndefined();
  }, 900_000);
});
