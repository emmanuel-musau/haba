import {
  applyCborEncoding,
  applyParamsToScript,
  byteString,
  deserializeAddress,
  NativeScript,
  scriptAddress,
  serializeAddressObj,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { cancel, pause } from "./control.js";
import { createStreams } from "./create.js";
import { decodePaymentStreamDatum } from "./datum.js";
import { deployedPayer, devnetReady, fundedChain } from "./devnet.fixture.js";
import { type Authorizer, authorizerHash, type Chain, registerAuthorizer } from "./tx.js";

/** Aiken V3 validator with a `ByteArray` parameter, single CBOR wrapping: withdraw accepts redeemer 1, publish redeemer 2. */
const WITHDRAW_1_PUBLISH_2 =
  "5887010100229800aba2aba1aab9eaab9dab9a9bae002488888966002646465300130063754003300800398040012444b30013370e9002001c4c8cdc3a40046eb4008c02cc028dd5002456600266e1d2006003899199119b8748010dd68021bad300c001300c300d001300a37540091640208040600e6010002600e00260086ea801e29344d9590021";

it("hashes a Plutus authorizer the same with one or two CBOR wrappings", () => {
  const hash = (code: string) => authorizerHash({ plutus: { code, version: "V3" }, redeemer: { data: { type: "JSON", content: { int: 1 } } } });
  expect(hash(WITHDRAW_1_PUBLISH_2)).toBe("ccac8feb130d07be034b14c100f8284d06cceb16cfc5878e67ac523d");
  expect(hash(applyCborEncoding(WITHDRAW_1_PUBLISH_2))).toBe("ccac8feb130d07be034b14c100f8284d06cceb16cfc5878e67ac523d");
});

describe.runIf(devnetReady)("script credential authorizers on a Yaci devnet", () => {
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

    const multisigAddress = serializeAddressObj(scriptAddress(credential.hash, credential.hash, true), 0);
    const byScript = await createStreams(a, [{ ...row, total: 50_000_000n }], {
      asset: { policy: "", name: "" },
      settings,
      version,
      authorizer: multisig,
      refundTo: multisigAddress,
      cosigners: [c.wallet],
    });
    const escrow = (await a.provider.fetchUTxOs(byScript.txHash)).find((u) =>
      u.output.amount.some((x) => x.unit === version.scriptHash + byScript.ids[0]),
    )!;
    expect(decodePaymentStreamDatum(escrow.output.plutusData!, 0)).toMatchObject({
      payer: credential,
      guardian: credential,
      refundTo: multisigAddress,
    });
    expect(deserializeAddress(escrow.output.address).stakeScriptCredentialHash).toBe(credential.hash);
  }, 600_000);

  it("registers a Plutus authorizer with its own redeemer, then creates and cancels as it", async () => {
    const { settings, version } = await deployedPayer();
    const a = await fundedChain("200");
    const nonce = byteString(Buffer.from(crypto.getRandomValues(new Uint8Array(8))).toString("hex"));
    const authorizer: Authorizer = {
      plutus: { code: applyParamsToScript(WITHDRAW_1_PUBLISH_2, [nonce], "JSON"), version: "V3" },
      redeemer: { data: { type: "JSON", content: { int: 1 } } },
      registerRedeemer: { data: { type: "JSON", content: { int: 2 } } },
    };
    const hash = authorizerHash(authorizer);
    await registerAuthorizer(a, authorizer);

    const now = BigInt(Date.now());
    const day = 86_400_000n;
    const own = await a.wallet.getChangeAddress();
    const created = await createStreams(
      a,
      [{ payee: own, total: 50_000_000n, start: now - day, end: now + 29n * day, payPeriod: 1000n }],
      { asset: { policy: "", name: "" }, settings, version, authorizer, refundTo: own },
    );
    const unit = version.scriptHash + created.ids[0];
    const escrow = (await a.provider.fetchUTxOs(created.txHash)).find((u) => u.output.amount.some((x) => x.unit === unit))!;
    expect(decodePaymentStreamDatum(escrow.output.plutusData!, 0).payer).toEqual({ type: "script", hash });

    await cancel(a, escrow, { versions: [version], validForMs: 240_000, authorizer });
    expect(await a.provider.fetchAddressUTxOs(escrow.output.address, unit)).toHaveLength(0);
  }, 600_000);
});
