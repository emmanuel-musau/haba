import { deserializeAddress, mint, NativeScript, output, resolveNativeScriptHash, stringToHex } from "@meshsdk/core";

import { type Chain, send } from "./tx.js";

/** tUSDCx, Haba's devnet and preprod test stablecoin (D18); not Circle's USDCx. */
export const TUSDCX_NAME = stringToHex("tUSDCx");
export const TUSDCX_DECIMALS = 6;

/** The tUSDCx policy of the test key `keyHash`: only that key can mint. */
export function tusdcxPolicy(keyHash: string): { script: NativeScript; policyId: string; unit: string } {
  const script: NativeScript = { type: "sig", keyHash };
  const policyId = resolveNativeScriptHash(script);
  return { script, policyId, unit: policyId + TUSDCX_NAME };
}

/** Mints `amount` base units of tUSDCx under `wallet`'s payment key to `to`, and waits for inclusion. */
export async function mintTusdcx(chain: Chain, to: string, amount: bigint): Promise<{ txHash: string; unit: string }> {
  const { pubKeyHash } = deserializeAddress(await chain.wallet.getChangeAddress());
  const { script, unit } = tusdcxPolicy(pubKeyHash);
  const txHash = await send(chain, [
    mint.native({ script, assets: { [TUSDCX_NAME]: amount } }),
    output({ address: to, value: { [unit]: amount } }),
  ]);
  return { txHash, unit };
}
