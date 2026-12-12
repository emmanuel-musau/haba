import { deserializeAddress, NativeScript } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { cancel, pause } from "./control.js";
import { createStreams } from "./create.js";
import { decodePaymentStreamDatum } from "./datum.js";
import { deployedPayer, devnetReady, fundedChain } from "./devnet.fixture.js";
import { authorizerHash, type Chain, registerAuthorizer } from "./tx.js";

describe.runIf(devnetReady)("a native multisig authorizer on a Yaci devnet", () => {
  it("pauses with 2 of 3 signatures but not 1, cancels, and creates as a script payer", async () => {
    const { chain: payer, settings, version, tusdcx } = await deployedPayer();
    const [a, b, c] = [await fundedChain("100"), await fundedChain("10"), await fundedChain("10")];
    const keyOf = async (x: Chain) => deserializeAddress(await x.wallet.getChangeAddress()).pubKeyHash;
    const multisig = {
      native: {
        type: "atLeast",
        required: 2,
        scripts: [{ type: "sig", keyHash: await keyOf(a) }, { type: "sig", keyHash: await keyOf(b) }, { type: "sig", keyHash: await keyOf(c) }],
      } as NativeScript,
    };
    const credential = { type: "script" as const, hash: authorizerHash(multisig) };
    await registerAuthorizer(a, multisig, [b.wallet]);

    const now = BigInt(Date.now());
    const day = 86_400_000n;
    const row = { payee: await c.wallet.getChangeAddress(), start: now - day, end: now + 29n * day, payPeriod: 1000n };
    const created = await createStreams(payer, [{ ...row, total: 3_000_000_000n, guardian: credential }], {
      asset: tusdcx.asset,
      settings,
      version,
    });
    const id = created.ids[0]!;
    const escrowAddress = (await payer.provider.fetchUTxOs(created.txHash)).find((u) =>
      u.output.amount.some((x) => x.unit === version.scriptHash + id),
    )!.output.address;
    const live = async () => (await payer.provider.fetchAddressUTxOs(escrowAddress, version.scriptHash + id))[0];
    const opts = { versions: [version], validForMs: 240_000, authorizer: multisig };

    const oneSignature = await pause(a, (await live())!, { ...opts, validForMs: 20_000 }).then(
      () => "",
      (e) => JSON.stringify(e?.cause ?? e?.message ?? e),
    );
    expect(oneSignature).toContain("ScriptWitnessNotValidating");

    await pause(a, (await live())!, { ...opts, validForMs: 20_000, cosigners: [b.wallet] });
    expect(decodePaymentStreamDatum((await live())!.output.plutusData!, 0).pausedAt).not.toBeNull();

    await cancel(a, (await live())!, { ...opts, cosigners: [c.wallet] });
    expect(await live()).toBeUndefined();

    const byScript = await createStreams(a, [{ ...row, total: 50_000_000n }], {
      asset: { policy: "", name: "" },
      settings,
      version,
      authorizer: multisig,
      cosigners: [c.wallet],
    });
    const escrow = (await a.provider.fetchUTxOs(byScript.txHash)).find((u) =>
      u.output.amount.some((x) => x.unit === version.scriptHash + byScript.ids[0]),
    )!;
    expect(decodePaymentStreamDatum(escrow.output.plutusData!, 0)).toMatchObject({ payer: credential, guardian: credential });
  }, 600_000);
});
