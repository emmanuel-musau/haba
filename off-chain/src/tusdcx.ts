import {
  deserializeAddress,
  IFetcher,
  ISubmitter,
  mint,
  MeshWallet,
  NativeScript,
  NetworkInput,
  output,
  resolveNativeScriptHash,
  stringToHex,
  TxBuilder,
} from "@meshsdk/core";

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
export async function mintTusdcx(
  { provider, network, wallet }: { provider: IFetcher & ISubmitter; network: NetworkInput; wallet: MeshWallet },
  to: string,
  amount: bigint,
): Promise<{ txHash: string; unit: string }> {
  const { pubKeyHash } = deserializeAddress(await wallet.getChangeAddress());
  const { script, unit } = tusdcxPolicy(pubKeyHash);
  const built = await new TxBuilder({ network, provider }).build(
    [mint.native({ script, assets: { [TUSDCX_NAME]: amount } }), output({ address: to, value: { [unit]: amount } })],
    { payer: wallet },
  );
  await built.sign();
  await built.submit();
  await built.awaitInclusion();
  return { txHash: built.txHash, unit };
}
