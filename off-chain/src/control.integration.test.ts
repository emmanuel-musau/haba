import { deserializeAddress, UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { cancel, clockIn, clockOut, pause, resume, topUp } from "./control.js";
import { createStreams } from "./create.js";
import { decodePaymentStreamDatum } from "./datum.js";
import { deployedPayer, devnetReady, fundedChain } from "./devnet.fixture.js";
import { earned } from "./earned.js";
import { payout } from "./payout.js";
import { history, label, stream, streamsByGuardian, streamsByPayee, streamsByPayer } from "./reads.js";

const wait = (until: bigint) => new Promise((r) => setTimeout(r, Math.max(0, Number(until) - Date.now() + 2000)));

describe.runIf(devnetReady)("control actions on a Yaci devnet", () => {
  it("runs pause, resume, top up and cancel with a key guardian, and clock in and out with a payout, and reads them back", async () => {
    const { chain: payer, settings, version, payer: payerAddress, tusdcx } = await deployedPayer();
    const guardian = await fundedChain("50");
    const payee = await fundedChain("50");
    const payeeAddress = await payee.wallet.getChangeAddress();
    const guardianKey = { type: "key" as const, hash: deserializeAddress(await guardian.wallet.getChangeAddress()).pubKeyHash };
    const { provider } = payer;
    const opts = { versions: [version], validForMs: 240_000 };
    const day = 86_400_000n;
    const now = BigInt(Date.now());

    const created = await createStreams(
      payer,
      [
        { payee: payeeAddress, guardian: guardianKey, total: 3_000_000_000n, start: now - day, end: now + 29n * day, payPeriod: 1000n, label: "May salary" },
        { payee: payeeAddress, guardian: guardianKey, total: 400_000_000n, start: now - 6n * day, end: now + 22n * day, workMs: 40n * 3_600_000n },
      ],
      { asset: tusdcx.asset, settings, version },
    );
    const [continuousId, clockedId] = created.ids as [string, string];
    const escrowAddress = (await provider.fetchUTxOs(created.txHash)).find((u) =>
      u.output.amount.some((a) => a.unit === version.scriptHash + continuousId),
    )!.output.address;
    const live = async (id: string) => {
      const utxo = (await provider.fetchAddressUTxOs(escrowAddress, version.scriptHash + id))[0];
      return utxo && { utxo, datum: decodePaymentStreamDatum(utxo.output.plutusData!, 0) };
    };
    const tagged = async (txHash: string, id: string) =>
      (await provider.fetchUTxOs(txHash)).filter((u) => u.output.plutusData === "5820" + id);
    const quantity = (u: UTxO, unit: string) => BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? 0);

    const beforePause = BigInt(Date.now());
    await pause(guardian, (await live(continuousId))!.utxo, { ...opts, validForMs: 20_000 });
    const paused = (await live(continuousId))!.datum;
    expect(paused.pausedAt).toBeGreaterThan(beforePause);
    expect(paused.pausedAt).toBeLessThanOrEqual(beforePause + 30_000n);

    await wait(paused.pausedAt!);
    await resume(guardian, (await live(continuousId))!.utxo, opts);
    const resumed = (await live(continuousId))!.datum;
    expect(resumed.pausedAt).toBeNull();
    expect(resumed.pausedFor).toBeGreaterThanOrEqual(0n);
    expect(resumed.pausedFor).toBeLessThan(60_000n);

    await topUp(payer, (await live(continuousId))!.utxo, { add: 300_000_000n, end: resumed.end + 3n * day }, opts);
    const toppedUp = (await live(continuousId))!;
    expect(toppedUp.datum.asset.total).toBe(3_300_000_000n);
    expect(toppedUp.datum.end).toBe(resumed.end + 3n * day);
    expect(quantity(toppedUp.utxo, tusdcx.unit)).toBe(3_300_000_000n);

    const cancelled = await cancel(guardian, toppedUp.utxo, opts);
    const [toPayee, refund] = await tagged(cancelled, continuousId);
    expect(toPayee!.output.address).toBe(payeeAddress);
    expect(refund!.output.address).toBe(payerAddress);
    expect(quantity(toPayee!, tusdcx.unit) + quantity(refund!, tusdcx.unit)).toBe(3_300_000_000n);
    expect(quantity(toPayee!, tusdcx.unit)).toBeGreaterThan(0n);
    expect(await live(continuousId)).toBeUndefined();

    await clockIn(payee, (await live(clockedId))!.utxo, { ...opts, validForMs: 10_000 });
    const clockedIn = (await live(clockedId))!.datum;
    expect(clockedIn.kind).toMatchObject({ type: "clocked", clockedInAt: expect.any(BigInt) });
    expect(clockedIn.pausedAt).toBeNull();

    await wait((clockedIn.kind as { clockedInAt: bigint }).clockedInAt + 5000n);
    await clockOut(payee, (await live(clockedId))!.utxo, { ...opts, validForMs: 10_000 });
    const clockedOut = (await live(clockedId))!.datum;
    const worked = clockedOut.pausedAt! - (clockedIn.kind as { clockedInAt: bigint }).clockedInAt;
    expect(clockedOut.kind).toMatchObject({ clockedInAt: null });
    expect(worked).toBeGreaterThan(0n);
    expect(earned(clockedOut, BigInt(Date.now()))).toBe((400_000_000n * worked) / (40n * 3_600_000n));

    await clockIn(payee, (await live(clockedId))!.utxo, { ...opts, validForMs: 10_000 });
    await pause(payer, (await live(clockedId))!.utxo, { ...opts, validForMs: 20_000 });
    const pausedByPayer = (await live(clockedId))!;
    expect(pausedByPayer.datum.kind).toMatchObject({ clockedInAt: null });
    expect(pausedByPayer.datum.pausedAt).not.toBeNull();

    await wait(pausedByPayer.datum.pausedAt!);
    const owed = earned(pausedByPayer.datum, pausedByPayer.datum.pausedAt!);
    const paidOut = await payout(payer, [pausedByPayer.utxo], opts);
    expect(paidOut.ids).toEqual([clockedId]);
    const [payslip] = await tagged(paidOut.txHashes[0]!, clockedId);
    expect(quantity(payslip!, tusdcx.unit)).toBe(owed);
    expect((await live(clockedId))!.datum.paid).toBe(owed);

    const reads = { versions: [version] };
    const ids = (escrows: { id: string }[]) => escrows.map((e) => e.id);
    expect(ids(await streamsByPayer(provider, { type: "key", hash: deserializeAddress(payerAddress).pubKeyHash }, reads))).toEqual([clockedId]);
    expect(ids(await streamsByPayee(provider, payeeAddress, reads))).toEqual([clockedId]);
    expect(ids(await streamsByGuardian(provider, guardianKey, reads))).toEqual([clockedId]);
    expect(await stream(provider, continuousId, reads)).toBeNull();
    expect((await stream(provider, clockedId, reads))?.datum.paid).toBe(owed);
    expect([await label(provider, continuousId, reads), await label(provider, clockedId, reads)]).toEqual(["May salary", ""]);

    const continuous = await history(provider, continuousId, reads);
    expect(continuous.map((e) => [e.action, e.received])).toEqual([
      ["Create", 0n],
      ["Pause", 0n],
      ["Resume", 0n],
      ["TopUp", 0n],
      ["Cancel", quantity(toPayee!, tusdcx.unit)],
    ]);
    expect(continuous.at(-1)!.datum).toBeNull();
    const clocked = await history(provider, clockedId, reads);
    expect(clocked.map((e) => [e.action, e.received])).toEqual([
      ["Create", 0n],
      ["ClockIn", 0n],
      ["ClockOut", 0n],
      ["ClockIn", 0n],
      ["Pause", 0n],
      ["Payout", owed],
    ]);
    expect(clocked.at(-1)!.datum!.paid).toBe(owed);
    for (const events of [continuous, clocked]) {
      expect(events.map((e) => e.time)).toEqual(events.map((e) => e.time).toSorted((a, b) => a - b));
    }
  }, 600_000);
});
