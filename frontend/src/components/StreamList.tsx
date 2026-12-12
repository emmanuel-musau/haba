import { earned, type Escrow, vested } from "haba-off-chain";
import type { ReactNode } from "react";

import { useChainNow } from "../clock";
import { copy } from "../copy";
import { assetInfo, formatAmount, formatDate, shortAddress } from "../format";
import { nextVesting } from "../statement";
import { statusOf } from "../status";
import { useReferences } from "../streams";
import { DAY_MS, payPeriodOf, rateOf } from "../terms";
import { Amount } from "./Amount";
import { StatusPill } from "./Balance";
import { StreamLink } from "./Shell";

const marks = {
  vested: "rounded-[2px] bg-vested",
  paid: "rounded-full bg-paid",
  payable: "rounded-[2px] border-2 border-payable-edge",
};

function Mini({ mark, label, value }: { mark: keyof typeof marks; label: string; value: string }) {
  return (
    <div>
      <span className="flex items-center gap-[5px]">
        <i className={`size-2 ${marks[mark]}`} />
        {label}
      </span>
      <b className="figures mt-[3px] block text-[16px] font-semibold text-text">{value}</b>
    </div>
  );
}

/** Each stream as a card: its status, real-time accrued figure, vested, paid and payable now, progress through its pay period, and `extra` below. */
export function StreamList({ streams, extra }: { streams: Escrow[]; extra?: (escrow: Escrow) => ReactNode }) {
  const now = useChainNow();
  const references = useReferences(streams.map((s) => s.id));
  return (
    <ul className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {streams.map((escrow) => {
        const { id, datum: d } = escrow;
        const { decimals } = assetInfo(d.asset);
        const status = statusOf(d, now);
        const v = vested(d, now);
        const next = status === "active" ? nextVesting(d, now) : null;
        const note =
          status === "paused"
            ? copy.states.paused(formatDate(d.pausedAt!))
            : status === "scheduled"
              ? copy.states.scheduled(formatDate(d.start), Number((d.start - now + DAY_MS - 1n) / DAY_MS))
              : status === "clockedOut"
                ? copy.incoming.hourly.pausedUntilClockIn
                : next
                  ? copy.balance.nextVesting(next.amount, next.date)
                  : copy.balance.vestsWithAccrued;
        const fmt = (q: bigint) => formatAmount(q, decimals);
        return (
          <li key={id} className="flex flex-col gap-3.5 rounded-3xl bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <StatusPill status={status} />
              <span className="text-[12px] text-text-2">{d.kind.type === "clocked" ? rateOf(d) : payPeriodOf(d)}</span>
            </div>
            <p className="text-[13px] text-text-2">
              <StreamLink id={id} className="font-semibold text-text underline-offset-2 hover:underline">
                {references[id] || copy.outgoing.viewStream}
              </StreamLink>{" "}
              · <span className="figures">{shortAddress(d.payee)}</span>
            </p>
            <div>
              <p className="mb-0.5 text-[12px] text-text-2">{copy.figures.accrued}</p>
              <p className="text-[44px] leading-[0.95] font-extrabold tracking-[-0.045em] whitespace-nowrap text-accrued">
                <Amount quantity={earned(d, now)} decimals={decimals} fractionClass="text-[0.55em] opacity-60" />
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2 text-[12px] text-text-2">
              <Mini mark="vested" label={copy.figures.vested} value={fmt(v)} />
              <Mini mark="paid" label={copy.figures.paid} value={fmt(d.paid)} />
              <Mini mark="payable" label={copy.figures.payableNow} value={fmt(v - d.paid)} />
            </div>
            {next && (
              <div className="flex flex-col gap-1.5">
                <div aria-hidden className="h-2 overflow-hidden rounded-[4px] bg-line">
                  <b className="block h-full bg-vested" style={{ width: next.pct }} />
                </div>
                <span className="text-[12px] text-text-2">{copy.balance.through(next.pct, next.period, next.periods)}</span>
              </div>
            )}
            <p className="mt-0.5 text-[13px] leading-[1.45] text-text">{note}</p>
            {extra?.(escrow)}
          </li>
        );
      })}
    </ul>
  );
}
