import { IFetcher, ISubmitter, MeshWallet, NetworkInput, TxBuilder, validity } from "@meshsdk/core";

import { constant } from "./earned.js";

/** A provider, the network to build for, and the wallet that signs and pays. */
export type Chain = { provider: IFetcher & ISubmitter; network: NetworkInput; wallet: MeshWallet };

/** Builds `parts` paid for by `wallet`, signs, submits and waits for inclusion. */
export async function send(
  { provider, network, wallet }: Chain,
  parts: Parameters<TxBuilder["build"]>[0],
): Promise<string> {
  const built = await new TxBuilder({ network, provider }).build(parts, { payer: wallet });
  await built.sign();
  await built.submit();
  await built.awaitInclusion();
  return built.txHash;
}

/**
 * A validity range from now, at most `max_validity_ms` wide (D7), and the bounds a script reads from it: the
 * lower bound is a slot start and the upper bound the start of the slot containing `lower + validForMs`.
 */
export function validityBounds({ provider, network }: Chain, validForMs = Number(constant("max_validity_ms"))) {
  if (validForMs <= 0 || validForMs > Number(constant("max_validity_ms"))) {
    throw new Error(`The validity range is at most ${constant("max_validity_ms")} ms`);
  }
  const builder = new TxBuilder({ network, provider });
  const lower = builder.timeAt(builder.slotAt(Date.now() - 1000, "up"));
  const upper = builder.timeAt(builder.slotAt(lower + validForMs));
  return { lower: BigInt(lower), upper: BigInt(upper), part: validity({ from: lower, until: upper }) };
}
