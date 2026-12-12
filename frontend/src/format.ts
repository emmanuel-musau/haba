import { hexToString } from "@meshsdk/core";

import { deployment } from "./chain";

type Asset = { policy: string; name: string };

/** The ticker and decimals of a streamed asset: ADA, the test stablecoin, or a token shown in whole units by its name. */
export function assetInfo({ policy, name }: Asset): { ticker: string; decimals: number } {
  if (policy === "" && name === "") return { ticker: "ADA", decimals: 6 };
  if (deployment?.tusdcx && policy === deployment.tusdcx.policyId && name === deployment.tusdcx.tokenName) {
    return { ticker: "tUSDCx", decimals: 6 };
  }
  const text = hexToString(name);
  return { ticker: /^[\x20-\x7e]+$/.test(text) ? text : name.slice(0, 8), decimals: 0 };
}

/** `quantity` in whole units with `places` decimals, rounded down, split so the decimals can be dimmed. */
export function amountParts(quantity: bigint, decimals: number, places: number): { whole: string; fraction: string } {
  const scale = 10n ** BigInt(decimals);
  const whole = (quantity / scale).toLocaleString("en-US");
  if (places === 0 || decimals === 0) return { whole, fraction: "" };
  const fraction = (quantity % scale).toString().padStart(decimals, "0").slice(0, places);
  return { whole, fraction: `.${fraction}` };
}

export const shortHex = (hex: string) => `${hex.slice(0, 8)}…${hex.slice(-6)}`;

export const shortAddress = (address: string) => `${address.slice(0, 12)}…${address.slice(-6)}`;
