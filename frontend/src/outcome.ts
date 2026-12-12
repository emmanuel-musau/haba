import type { BuiltTx } from "@meshsdk/core";
import { outputLabels, unitOf } from "haba-off-chain";

type Asset = { policy: string; name: string };

/** What the outputs labelled `label` in a built transaction hold, of `asset` and of lovelace. */
export function heldBy(built: Pick<BuiltTx, "outputs">, label: keyof typeof outputLabels, asset: Asset) {
  const { unit } = unitOf(asset);
  return built.outputs
    .filter((o) => o.label === outputLabels[label])
    .reduce((sum, o) => ({ asset: sum.asset + (o.value[unit] ?? 0n), lovelace: sum.lovelace + o.value.lovelace }), {
      asset: 0n,
      lovelace: 0n,
    });
}

/** The bounds a built transaction's validity range reads, in POSIX ms. */
export function boundsOf(built: Pick<BuiltTx, "validity">) {
  const { from, until } = built.validity ?? {};
  if (from === undefined || until === undefined) throw new Error("The transaction has no validity range");
  return { lower: BigInt(from), upper: BigInt(until) };
}
