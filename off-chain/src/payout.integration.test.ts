import { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { createStreams, type StreamRow } from "./create.js";
import { decodePaymentStreamDatum } from "./datum.js";
import { deployedPayer, devnetReady, forcePayout, freshAddress, holds, txBounds } from "./devnet.fixture.js";
import { constant, vested } from "./earned.js";
import type { Escrow } from "./escrow.js";
import { payout } from "./payout.js";

// The devnet's 300 s safe zone cannot place a 600 s upper bound.
const validForMs = 240_000;

describe.runIf(devnetReady)("payout on a Yaci devnet", () => {
  it("pays one payment stream, refuses it again in the same interval, then pays and closes nine in batches of the default size", async () => {
    const { chain, settings, version, payer, tusdcx } = await deployedPayer();
    const { provider } = chain;
    const [p1, p2, p3] = [await freshAddress(), await freshAddress(), await freshAddress()];
    const now = BigInt(Date.now());
    const day = 86_400_000n;
    const running = (payee: string, total: bigint): StreamRow => ({ payee, total, start: now - 6n * day, end: now + 24n * day, payPeriod: 1000n });
    const rows: StreamRow[] = [
      running(p1, 3_000_000_000n),
      running(p2, 3_000_000_000n),
      running(p3, 3_000_000_000n),
      { payee: p1, total: 300_000_000n, start: now - 31n * day, end: now - day, payPeriod: 1000n },
      { payee: p3, total: 400_000_000n, start: now - 29n * day, end: now - day, workMs: 40n * 3_600_000n },
      ...[p1, p2, p3, p1].map((p) => running(p, 1_000_000_000n)),
    ];
    const tokens = await createStreams(chain, rows, { asset: tusdcx.asset, settings, version });
    const ada = await createStreams(chain, [running(p2, 100_000_000n)], { asset: { policy: "", name: "" }, settings, version });
    const ids = [...tokens.ids, ...ada.ids];

    const unitOf = (id: string) => version.scriptHash + id;
    const holding = (outputs: UTxO[], id: string) => outputs.find((u) => u.output.amount.some((a) => a.unit === unitOf(id)));
    const tagged = (outputs: UTxO[], id: string) => outputs.filter((u) => u.output.plutusData === "5820" + id);
    const quantity = (u: UTxO, unit: string) => BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? 0);
    const created = [...(await provider.fetchUTxOs(tokens.txHash)), ...(await provider.fetchUTxOs(ada.txHash))];
    const escrows = ids.map((id) => holding(created, id)!);
    const outputsOf = async (txHashes: string[]) => (await Promise.all(txHashes.map((h) => provider.fetchUTxOs(h)))).flat();
    const expectPaid = (outputs: UTxO[], id: string, unit: string) => {
      const next = decodePaymentStreamDatum(holding(outputs, id)!.output.plutusData!, 0);
      const [payee] = tagged(outputs, id);
      expect(next.paidPeriods).toBe(1n);
      expect(next.paid).toBeGreaterThan(0n);
      expect(quantity(payee!, unit)).toBe(next.paid);
      return { next, payee: payee! };
    };

    const first = await payout(chain, [escrows[0]!], { versions: [version], validForMs });
    expect(first).toMatchObject({ ids: [ids[0]] });
    const firstOutputs = await outputsOf(first.txHashes);
    const { payee } = expectPaid(firstOutputs, ids[0]!, tusdcx.unit);
    expect(payee.output.address).toBe(p1);
    expect(quantity(holding(firstOutputs, ids[0]!)!, "lovelace")).toBe(
      quantity(escrows[0]!, "lovelace") - quantity(payee, "lovelace") - constant("agent_fee_lovelace"),
    );

    expect(await payout(chain, [holding(firstOutputs, ids[0]!)!], { versions: [version], validForMs })).toEqual({ txHashes: [], ids: [] });

    const batch = await payout(chain, escrows.slice(1), { versions: [version], validForMs });
    expect(batch.txHashes).toHaveLength(2);
    expect(batch.ids).toEqual(ids.slice(1));
    const outputs = await outputsOf(batch.txHashes);
    expect(expectPaid(outputs, ids[1]!, tusdcx.unit).payee.output.address).toBe(p2);
    expect(expectPaid(outputs, ids[2]!, tusdcx.unit).payee.output.address).toBe(p3);
    expect(expectPaid(outputs, ids[9]!, "lovelace").payee.output.address).toBe(p2);
    for (const id of ids.slice(5, 9)) expectPaid(outputs, id, tusdcx.unit);

    const [finished, finishedRefund] = tagged(outputs, ids[3]!);
    expect(finished!.output.address).toBe(p1);
    expect(quantity(finished!, tusdcx.unit)).toBe(300_000_000n);
    expect(finishedRefund!.output.address).toBe(payer);
    const [neverClocked, ...more] = tagged(outputs, ids[4]!);
    expect(more).toHaveLength(0);
    expect(neverClocked!.output.address).toBe(payer);
    expect(quantity(neverClocked!, tusdcx.unit)).toBe(400_000_000n);
    for (const id of [ids[3]!, ids[4]!]) {
      expect(holding(outputs, id)).toBeUndefined();
      expect(await holds(provider, escrows[3]!.output.address, unitOf(id))).toBe(0n);
    }
  }, 600_000);

  it("pays 60 s pay periods only from the payout boundary, and the node refuses a payout of owed + 1", async () => {
    const { chain, settings, version, tusdcx } = await deployedPayer();
    const { provider } = chain;
    const interval = constant("min_payout_interval_ms");
    const now = BigInt(Date.now());
    // The first payout interval of `periodic` ends 150 s from now.
    const start = now - interval + 150_000n;
    const length = 30n * 86_400_000n;
    const total = 3_000_000_000n;
    const { txHash, ids } = await createStreams(
      chain,
      [
        { payee: await freshAddress(), total, start, end: start + length, payPeriod: 60_000n },
        { payee: await freshAddress(), total, start: now - 6n * 86_400_000n, end: now + 24n * 86_400_000n, payPeriod: 1000n },
      ],
      { asset: tusdcx.asset, settings, version },
    );
    const [periodicId, dueId] = ids as [string, string];
    const escrowAddress = (await provider.fetchUTxOs(txHash)).find((u) => u.output.amount.some((a) => a.unit === version.scriptHash + periodicId))!
      .output.address;
    const live = async (id: string) => (await provider.fetchAddressUTxOs(escrowAddress, version.scriptHash + id))[0]!;
    const paidBy = async (hash: string, id: string) =>
      BigInt((await provider.fetchUTxOs(hash)).find((u) => u.output.plutusData === "5820" + id)!.output.amount.find((a) => a.unit === tusdcx.unit)!.quantity);
    const opts = { versions: [version], validForMs };
    const owed = (e: Escrow, lower: bigint) => vested(e.datum, lower) - e.datum.paid;
    const causes = (e: any): string => (e ? `${e.message ?? JSON.stringify(e)} ${causes(e.cause)}` : "");
    const refusal = (p: Promise<unknown>) => p.then(() => "accepted", (e) => (e?.code === "REJECTED" ? causes(e) : `not by the node: ${causes(e)}`));
    const scriptFailed = /ValidationTagMismatch \(IsValid True\) \(FailedUnexpectedly \(PlutusFailure/;

    expect(await payout(chain, [await live(periodicId)], opts)).toEqual({ txHashes: [], ids: [] });
    expect(await refusal(forcePayout(chain, [await live(periodicId)], owed, opts))).toMatch(scriptFailed);
    expect(await refusal(forcePayout(chain, [await live(dueId)], (e, lower) => owed(e, lower) + 1n, opts))).toMatch(scriptFailed);
    const honest = await forcePayout(chain, [await live(dueId)], owed, opts);
    const dueDatum = decodePaymentStreamDatum((await provider.fetchUTxOs(txHash)).find((u) => u.output.amount.some((a) => a.unit === version.scriptHash + dueId))!.output.plutusData!, 0);
    expect(await paidBy(honest, dueId)).toBe(vested(dueDatum, (await txBounds(chain, honest)).lower));

    await new Promise((r) => setTimeout(r, Math.max(0, Number(start + interval) - Date.now() + 2000)));
    const paid = await payout(chain, [await live(periodicId)], opts);
    const { lower } = await txBounds(chain, paid.txHashes[0]!);
    const accrued = lower - start;
    expect(await paidBy(paid.txHashes[0]!, periodicId)).toBe((total * (accrued - (accrued % 60_000n))) / length);
  }, 600_000);
});
