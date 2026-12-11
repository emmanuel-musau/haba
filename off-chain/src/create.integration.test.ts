import { deserializeAddress } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { createStreams, type StreamRow } from "./create.js";
import { decodePaymentStreamDatum } from "./datum.js";
import { deployedPayer, devnetReady, freshAddress, holds } from "./devnet.fixture.js";

describe.runIf(devnetReady)("createStreams on a Yaci devnet", () => {
  it("creates a clocked payment stream, then a batch of 10, at the payer's stake credential", async () => {
    const { env, chain, settings, version, pubKeyHash, stakeCredentialHash, tusdcx } = await deployedPayer();
    const { provider } = chain;
    expect(stakeCredentialHash).toMatch(/^[0-9a-f]{56}$/);
    const opts = { asset: tusdcx.asset, settings, version };
    const payeeAddress = await freshAddress();
    const start = BigInt(Date.now());
    const day = 86_400_000n;
    const clocked: StreamRow = { payee: payeeAddress, total: 1_000_000_000n, start, end: start + 28n * day, workMs: 40n * 3_600_000n };
    const continuous = (i: number): StreamRow => ({
      payee: payeeAddress,
      total: 3_000_000_000n,
      start,
      end: start + 30n * day,
      payPeriod: 1000n,
      label: `Payroll row ${i}`,
    });

    const escrow = async (txHash: string, id: string) => {
      const utxo = (await provider.fetchUTxOs(txHash)).find((u) => u.output.amount.some((a) => a.unit === version.scriptHash + id))!;
      return { address: deserializeAddress(utxo.output.address), utxo, datum: decodePaymentStreamDatum(utxo.output.plutusData!, 0) };
    };

    const one = await createStreams(chain, [clocked], opts);
    expect(one.ids).toHaveLength(1);
    const single = await escrow(one.txHash, one.ids[0]!);
    expect(single.address).toMatchObject({ scriptHash: version.scriptHash, stakeCredentialHash });
    expect(single.datum).toMatchObject({
      payPeriod: 1000n,
      pausedAt: start,
      pausedFor: 0n,
      kind: { type: "clocked", workMs: clocked.workMs, clockedInAt: null },
      guardian: { type: "key", hash: pubKeyHash },
    });
    expect(await holds(provider, env.treasury, tusdcx.unit)).toBe(5_000_000n);

    const batch = await createStreams(chain, [...Array.from({ length: 9 }, (_, i) => continuous(i)), clocked], opts);
    expect(new Set(batch.ids).size).toBe(10);
    for (const [i, id] of batch.ids.entries()) {
      const { address, utxo, datum } = await escrow(batch.txHash, id);
      expect(address).toMatchObject({ scriptHash: version.scriptHash, stakeCredentialHash });
      expect(utxo.output.amount.find((a) => a.unit === tusdcx.unit)?.quantity).toBe(String(datum.asset.total));
      expect(datum.kind.type).toBe(i === 9 ? "clocked" : "continuous");
    }
    expect(await holds(provider, env.treasury, tusdcx.unit)).toBe(
      5_000_000n + ((9n * 3_000_000_000n + 1_000_000_000n) * 50n) / 10_000n,
    );
    const metadata: { label: string; json_metadata: { msg: string[] } }[] = await (provider as any).get(
      `txs/${batch.txHash}/metadata`,
    );
    expect(metadata.find((m) => m.label === "674")?.json_metadata.msg).toEqual([
      ...Array.from({ length: 9 }, (_, i) => `Payroll row ${i}`),
      "",
    ]);
  }, 420_000);
});
