import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { config as loadDotenv } from "dotenv";
import { deserializeAddress, MeshWallet } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import { createStreams, type StreamRow } from "./create.js";
import { decodePaymentStreamDatum } from "./datum.js";
import { deploy } from "./deploy.js";
import { connect } from "./node.js";
import { mintTusdcx, TUSDCX_NAME, tusdcxPolicy } from "./tusdcx.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

describe.runIf(indexerUrl !== "" && hasBundledBlueprint())("createStreams on a Yaci devnet", () => {
  it("creates a clocked payment stream, then a batch of 10, at the payer's stake credential", async () => {
    const words = (w: string | string[]) => (Array.isArray(w) ? w : w.split(" "));
    const treasuryWallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: words(MeshWallet.brew()) } });
    await treasuryWallet.init();
    const env = {
      network: "preprod" as const,
      networkId: 0 as const,
      provider: { kind: "yaci" as const, url: indexerUrl, adminUrl },
      mnemonic: words(MeshWallet.brew()),
      treasury: await treasuryWallet.getChangeAddress(),
    };
    const { deployment } = await deploy(env, "devnet", { file: join(mkdtempSync(join(tmpdir(), "haba-create-")), "devnet.json") });
    const chain = await connect(env);
    const { provider, wallet } = chain;
    const payer = await wallet.getChangeAddress();
    const { pubKeyHash, stakeCredentialHash } = deserializeAddress(payer);
    expect(stakeCredentialHash).toMatch(/^[0-9a-f]{56}$/);
    const { unit, policyId } = tusdcxPolicy(pubKeyHash);
    await mintTusdcx(chain, payer, 100_000_000_000n);

    const version = deployment.paymentStreams.find((v) => v.version === deployment.current)!;
    const opts = { asset: { policy: policyId, name: TUSDCX_NAME }, settings: deployment.settings!, version };
    const payeeWallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: words(MeshWallet.brew()) } });
    await payeeWallet.init();
    const payeeAddress = await payeeWallet.getChangeAddress();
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
    const treasuryHolds = async () =>
      (await provider.fetchAddressUTxOs(env.treasury, unit))
        .flatMap((u) => u.output.amount)
        .filter((a) => a.unit === unit)
        .reduce((sum, a) => sum + BigInt(a.quantity), 0n);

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
    expect(await treasuryHolds()).toBe(5_000_000n);

    const batch = await createStreams(chain, [...Array.from({ length: 9 }, (_, i) => continuous(i)), clocked], opts);
    expect(new Set(batch.ids).size).toBe(10);
    for (const [i, id] of batch.ids.entries()) {
      const { address, utxo, datum } = await escrow(batch.txHash, id);
      expect(address).toMatchObject({ scriptHash: version.scriptHash, stakeCredentialHash });
      expect(utxo.output.amount.find((a) => a.unit === unit)?.quantity).toBe(String(datum.asset.total));
      expect(datum.kind.type).toBe(i === 9 ? "clocked" : "continuous");
    }
    expect(await treasuryHolds()).toBe(5_000_000n + (9n * 3_000_000_000n + 1_000_000_000n) * 50n / 10_000n);
    const metadata: { label: string; json_metadata: { msg: string[] } }[] = await (provider as any).get(
      `txs/${batch.txHash}/metadata`,
    );
    expect(metadata.find((m) => m.label === "674")?.json_metadata.msg).toEqual([
      ...Array.from({ length: 9 }, (_, i) => `Payroll row ${i}`),
      "",
    ]);
  }, 420_000);
});
