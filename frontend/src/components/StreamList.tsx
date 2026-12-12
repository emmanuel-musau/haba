import { earned, type Escrow, vested } from "haba-off-chain";
import type { ReactNode } from "react";

import { useChainNow } from "../clock";
import { copy } from "../copy";
import { assetInfo, shortHex } from "../format";
import { statusOf } from "../status";
import { Amount } from "./Amount";
import { StreamLink } from "./Shell";

function Figure({
  label,
  quantity,
  decimals,
  tone,
}: {
  label: string;
  quantity: bigint;
  decimals: number;
  tone: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-micro font-semibold text-text-3">{label}</dt>
      <dd className={`text-body font-extrabold ${tone}`}>
        <Amount quantity={quantity} decimals={decimals} />
      </dd>
    </div>
  );
}

/** The accrued, vested, paid and payable now figures of a stream. */
export function Figures({
  figures: { accrued, vested, paid },
  decimals,
}: {
  figures: { accrued: bigint; vested: bigint; paid: bigint };
  decimals: number;
}) {
  return (
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Figure
        label={copy.figures.accrued}
        quantity={accrued}
        decimals={decimals}
        tone="text-accrued"
      />
      <Figure
        label={copy.figures.vested}
        quantity={vested}
        decimals={decimals}
        tone="text-vested"
      />
      <Figure
        label={copy.figures.paid}
        quantity={paid}
        decimals={decimals}
        tone="text-paid"
      />
      <Figure
        label={copy.figures.payableNow}
        quantity={vested - paid}
        decimals={decimals}
        tone="text-payable"
      />
    </dl>
  );
}

/** Each stream, with `extra` below its figures, and its live accrued figure and the vested, paid and payable now figures, computed from its datum at the chain's time. */
export function StreamList({
  streams,
  extra,
}: {
  streams: Escrow[];
  extra?: (escrow: Escrow) => ReactNode;
}) {
  const now = useChainNow();
  return (
    <ul className="flex flex-col gap-3">
      {streams.map((escrow) => {
        const { id, datum } = escrow;
        const { ticker, decimals } = assetInfo(datum.asset);
        const v = vested(datum, now);
        return (
          <li
            key={id}
            className="grid gap-4 rounded-inner bg-surface p-6 sm:grid-cols-[1fr_auto]"
          >
            <div className="flex flex-col gap-1">
              <span className="text-micro font-semibold text-text-3">
                {copy.figures.stream}
              </span>
              <StreamLink id={id} className="figures text-small font-semibold">
                {shortHex(id)}
              </StreamLink>
              <span className="text-micro text-text-2">
                {copy.status[statusOf(datum, now)]} · {ticker}
              </span>
            </div>
            <Figures
              figures={{
                accrued: earned(datum, now),
                vested: v,
                paid: datum.paid,
              }}
              decimals={decimals}
            />
            {extra && <div className="sm:col-span-2">{extra(escrow)}</div>}
          </li>
        );
      })}
    </ul>
  );
}
