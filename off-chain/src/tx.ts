import {
  BlockInfo,
  BuiltTx,
  certificate,
  deserializeAddress,
  guard,
  IFetcher,
  ISubmitter,
  MeshFormatWallet,
  NativeScript,
  NetworkInput,
  PlutusScript,
  RedeemerInput,
  Signer,
  TxBuilder,
  validity,
  withdrawal,
} from "@meshsdk/core";

import { constant } from "./earned.js";

/** A provider, the network to build for, and the wallet that signs and pays: a `MeshWallet` or a browser wallet. */
export type Chain = {
  provider: IFetcher & ISubmitter & { fetchLatestBlock(): Promise<BlockInfo> };
  network: NetworkInput;
  wallet: MeshFormatWallet & Signer;
  /** Sees each transaction once built and before the wallet signs it; throwing stops it unsigned. */
  review?: (built: BuiltTx) => Promise<void>;
  /** Told the hash of each transaction once submitted, before it is included. */
  submitted?: (txHash: string) => void;
};

/** A script credential, which authorises by a withdrawal of 0 from its registered stake credential (D8). */
export type Authorizer =
  | { native: NativeScript }
  | {
      plutus: PlutusScript;
      redeemer: RedeemerInput;
      /** What the script runs with when `registerAuthorizer` registers it; `redeemer` when left out. */
      registerRedeemer?: RedeemerInput;
    };

/** Builds `parts` paid for by `wallet`, has `review` see it, signs with the wallet and `cosigners`, submits and waits for inclusion. */
export async function send(
  { provider, network, wallet, review, submitted }: Chain,
  parts: Parameters<TxBuilder["build"]>[0],
  cosigners: Signer[] = [],
): Promise<string> {
  const built = await new TxBuilder({ network, provider }).build(parts, { payer: wallet });
  await review?.(built);
  await built.sign(cosigners.length > 0 ? { signers: [wallet, ...cosigners] } : undefined);
  await built.submit();
  submitted?.(built.txHash);
  await built.awaitInclusion();
  return built.txHash;
}

/**
 * A validity range from now, at most `max_validity_ms` wide (D7), and the bounds a script reads from it: the
 * lower bound is a slot start no later than the chain tip, which the node checks it against, and the upper
 * bound the start of the slot containing `lower + validForMs`.
 */
export async function validityBounds({ provider, network }: Chain, validForMs = Number(constant("max_validity_ms"))) {
  if (validForMs <= 0 || validForMs > Number(constant("max_validity_ms"))) {
    throw new Error(`The validity range is at most ${constant("max_validity_ms")} ms`);
  }
  const builder = new TxBuilder({ network, provider });
  const tip = Number((await provider.fetchLatestBlock()).slot);
  const lower = builder.timeAt(Math.min(builder.slotAt(Date.now() - 1000, "up"), tip));
  const upper = builder.timeAt(builder.slotAt(lower + validForMs));
  return { lower: BigInt(lower), upper: BigInt(upper), part: validity({ from: lower, until: upper }) };
}

const withdrawZero = (a: Authorizer) =>
  "native" in a
    ? withdrawal.native({ script: a.native, amount: 0n })
    : withdrawal.plutus({ script: a.plutus, amount: 0n, redeemer: a.redeemer });

/** The script hash `authorizer`'s withdrawal of 0 is from, whichever CBOR wrapping its code has. */
export function authorizerHash(a: Authorizer): string {
  const { witness } = withdrawZero(a);
  if (witness.type === "key" || !witness.script.scriptHash) throw new Error("The authorizer has no attached script");
  return witness.script.scriptHash;
}

/** What makes `is_authorized` pass: the wallet's key as a required signer, or `authorizer`'s withdrawal of 0. */
export async function authorization({ wallet }: Chain, authorizer?: Authorizer) {
  if (!authorizer) return guard.pubKey({ keyHash: deserializeAddress(await wallet.getChangeAddress()).pubKeyHash });
  return withdrawZero(authorizer);
}

/** Registers `authorizer`'s stake credential, which its withdrawals of 0 need; the wallet pays the deposit. */
export function registerAuthorizer(chain: Chain, authorizer: Authorizer, cosigners: Signer[] = []) {
  const builder = new TxBuilder({ network: chain.network, provider: chain.provider });
  const stake = builder.rewardAddress({ type: "SCRIPT", value: authorizerHash(authorizer) });
  const witness =
    "native" in authorizer
      ? { native: authorizer.native }
      : { plutus: authorizer.plutus, redeemer: authorizer.registerRedeemer ?? authorizer.redeemer };
  return send(chain, [certificate.stakeRegistration({ stake, witness })], cosigners);
}
