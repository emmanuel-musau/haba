import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, spend, TxBuilder } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import { applyFee, deploy, proposeFee, readHistory, referenceHolder, retire } from "./deploy.js";
import { connect } from "./node.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("deploy on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error("Devnet is live but no bundled blueprint — build the on-chain component first.");
    });
  });
}

describe.runIf(indexerUrl !== "" && hasBundledBlueprint())("deploy on a Yaci devnet", () => {
  it("deploys, changes the fee after the delay, records each step and retires", async () => {
    const brewed = MeshWallet.brew();
    const treasuryWallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: MeshWallet.brew() as string[] } });
    await treasuryWallet.init();
    const env = {
      network: "preprod" as const,
      networkId: 0 as const,
      provider: { kind: "yaci" as const, url: indexerUrl, adminUrl },
      mnemonic: Array.isArray(brewed) ? brewed : String(brewed).split(" "),
      treasury: await treasuryWallet.getChangeAddress(),
    };
    const file = join(mkdtempSync(join(tmpdir(), "haba-deploy-")), "devnet.json");

    const first = await deploy(env, "devnet", { file });
    expect(first.changed).toBe(true);
    expect(first.deployment.settings!.fee.current).toEqual({ feeBps: "50", treasury: env.treasury });
    const second = await deploy(env, "devnet", { file });
    expect(second).toEqual({ deployment: first.deployment, changed: false });

    const { provider, wallet, network } = await connect(env);
    const { settings } = first.deployment;
    const [published] = await provider.fetchAddressUTxOs(first.deployment.paymentStreams[0]!.reference!.address);
    const reclaim = await new TxBuilder({ network, provider }).build(
      [spend.native({ utxo: published!, script: referenceHolder(settings!.owner) })],
      { payer: wallet },
    );
    await reclaim.sign();
    await reclaim.submit();
    await reclaim.awaitInclusion();
    const republished = await deploy(env, "devnet", { file });
    expect(republished.changed).toBe(true);
    const [v1] = republished.deployment.paymentStreams;
    expect(v1!.reference!.txHash).not.toBe(published!.input.txHash);
    expect(first.deployment.current).toBe(1);
    expect(await provider.fetchAddressUTxOs(settings!.address, settings!.policyId + settings!.tokenName)).toHaveLength(1);
    const [reference] = await provider.fetchUTxOs(v1!.reference!.txHash, v1!.reference!.outputIndex);
    expect(reference!.output.scriptHash).toBe(v1!.scriptHash);
    expect((await provider.fetchAccountInfo(v1!.rewardAddress)).active).toBe(true);

    await proposeFee(env, "devnet", { feeBps: 75n }, { file });
    await expect(applyFee(env, "devnet", { file })).rejects.toThrow("applies from");
    const { nextApply } = (await deploy(env, "devnet", { file })).deployment.settings!.fee;
    await new Promise((r) => setTimeout(r, nextApply! - Date.now() + 2000));
    await applyFee(env, "devnet", { file });
    const applied = await deploy(env, "devnet", { file });
    expect(applied.deployment.settings!.fee).toEqual({
      current: { feeBps: "75", treasury: settings!.fee.current.treasury },
      next: null,
      nextApply: null,
    });

    const lovelace = async () =>
      (await provider.fetchAddressUTxOs(await wallet.getChangeAddress()))
        .flatMap((u) => u.output.amount)
        .filter((a) => a.unit === "lovelace")
        .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
    const before = await lovelace();
    // As after a crash between a registration landing and the record saving it.
    const unsaved = JSON.parse(readFileSync(file, "utf8"));
    delete unsaved.paymentStreams[0].registered;
    writeFileSync(file, JSON.stringify(unsaved));
    await retire(env, "devnet", { file });
    expect(await provider.fetchAddressUTxOs(settings!.address)).toHaveLength(0);
    expect(await provider.fetchAddressUTxOs(v1!.reference!.address)).toHaveLength(0);
    expect((await provider.fetchAccountInfo(v1!.rewardAddress)).active).toBe(false);
    expect(await lovelace()).toBeGreaterThan(before + 2_000_000n + 30_000_000n);
    expect(existsSync(file)).toBe(false);
    expect(readHistory(file).map((e) => e.event)).toEqual([
      "settings-launched",
      "payment-stream-published",
      "stake-registered",
      "payment-stream-published",
      "fee-proposed",
      "fee-applied",
      "retired",
    ]);
  }, 420_000);
});
