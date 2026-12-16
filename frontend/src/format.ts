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

const two = (n: bigint) => n.toString().padStart(2, "0");

/** A duration as hh:mm:ss. */
export const formatClock = (ms: bigint) => `${two(ms / 3_600_000n)}:${two((ms / 60_000n) % 60n)}:${two((ms / 1000n) % 60n)}`;

/** A duration as hours and minutes, such as "41 h 12 m". */
export const formatHours = (ms: bigint) => `${ms / 3_600_000n} h ${two((ms / 60_000n) % 60n)} m`;

export const shortHex = (hex: string) => `${hex.slice(0, 8)}…${hex.slice(-6)}`;

export const shortAddress = (address: string) => `${address.slice(0, 12)}…${address.slice(-6)}`;

/** `quantity` as text in whole units with `places` decimals. */
export const formatAmount = (quantity: bigint, decimals: number, places = 2) => {
  const { whole, fraction } = amountParts(quantity, decimals, places);
  return whole + fraction;
};

/** `quantity` with its ticker, such as "1,000.00 tUSDCx". */
export const formatAsset = (quantity: bigint, asset: Asset, places = 2) => {
  const { ticker, decimals } = assetInfo(asset);
  return `${formatAmount(quantity, decimals, places)} ${ticker}`;
};

/** Text such as "1,250.5" as a quantity with `decimals`, or null when it is not a positive amount with at most `decimals` places. */
export function parseAmount(text: string, decimals: number): bigint | null {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text.trim().replaceAll(",", ""));
  if (!match || (match[2] ?? "").length > decimals) return null;
  const quantity = BigInt(match[1]!) * 10n ** BigInt(decimals) + BigInt((match[2] ?? "").padEnd(decimals, "0") || "0");
  return quantity > 0n ? quantity : null;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

export const formatDate = (ms: bigint) => dateFormat.format(new Date(Number(ms)));

export const formatDateTime = (ms: bigint) => timeFormat.format(new Date(Number(ms)));
