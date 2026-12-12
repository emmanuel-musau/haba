import { amountParts } from "../format";

/** An amount in tabular figures with its decimals dimmed to 55%. */
export function Amount({ quantity, decimals, places = 2 }: { quantity: bigint; decimals: number; places?: number }) {
  const { whole, fraction } = amountParts(quantity, decimals, places);
  return (
    <span className="figures">
      {whole}
      <span className="opacity-55">{fraction}</span>
    </span>
  );
}
