import { amountParts } from "../format";

/** An amount in tabular figures with its decimals dimmed to 55%. */
export function Amount({
  quantity,
  decimals,
  places = 2,
  fractionClass = "",
}: {
  quantity: bigint;
  decimals: number;
  places?: number;
  fractionClass?: string;
}) {
  const { whole, fraction } = amountParts(quantity, decimals, places);
  return (
    <span className="figures">
      {whole}
      <span className={`opacity-55 ${fractionClass}`}>{fraction}</span>
    </span>
  );
}
