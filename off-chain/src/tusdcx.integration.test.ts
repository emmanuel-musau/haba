import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { connect, topupOnDevnet } from "./node.js";
import { mintTusdcx, TUSDCX_DECIMALS } from "./tusdcx.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

describe.runIf(indexerUrl !== "")("tUSDCx on a Yaci devnet", () => {
  it("mints 10,000 tUSDCx to another address and reads it back", async () => {
    const words = (w: string | string[]) => (Array.isArray(w) ? w : w.split(" "));
    const { provider, wallet, network } = await connect({
      network: "preprod",
      networkId: 0,
      provider: { kind: "yaci", url: indexerUrl, adminUrl },
      mnemonic: words(MeshWallet.brew()),
    });
    const issuer = await wallet.getChangeAddress();
    await topupOnDevnet(provider, issuer, "100");
    for (let i = 0; (await provider.fetchAddressUTxOs(issuer)).length === 0; i++) {
      if (i === 30) throw new Error("The devnet faucet funds did not arrive");
      await new Promise((r) => setTimeout(r, 1000));
    }
    const payee = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: words(MeshWallet.brew()) } });
    await payee.init();
    const to = await payee.getChangeAddress();

    const amount = 10_000n * 10n ** BigInt(TUSDCX_DECIMALS);
    const { unit } = await mintTusdcx({ provider, network, wallet }, to, amount);

    const held = (await provider.fetchAddressUTxOs(to, unit))
      .flatMap((u) => u.output.amount)
      .filter((a) => a.unit === unit)
      .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
    expect(held).toBe(amount);
  }, 120_000);
});
