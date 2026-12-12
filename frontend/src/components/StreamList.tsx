import type { Escrow } from "haba-off-chain";
import type { ReactNode } from "react";

import { useChainNow } from "../clock";
import { copy } from "../copy";
import { assetInfo, formatAmount, formatDate, shortHex } from "../format";
import { nextVesting } from "../statement";
import { leadOf, splitOf, statusOf } from "../status";
import { useReferences } from "../streams";
import { DAY_MS, payPeriodOf, rateOf } from "../terms";
import { Amount } from "./Amount";
import { StatusPill } from "./Balance";
import { StreamLink } from "./Shell";

const marks = {
  vested: "rounded-[2px] bg-vested",
  paid: "rounded-full bg-paid",
};

const leadTones = { accrued: "text-accrued", vested: "text-vested", paid: "text-paid" };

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

/** Each stream as a card: its status, the figure it leads with in real time, the rest of its split, progress through its pay period, and `extra` below. */
export function StreamList({ streams, extra }: { streams: Escrow[]; extra?: (escrow: Escrow) => ReactNode }) {
  const now = useChainNow();
  const references = useReferences(streams.map((s) => s.id));
  return (
    <ul className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {streams.map((escrow) => {
        const { id, datum: d } = escrow;
        const { decimals } = assetInfo(d.asset);
        const status = statusOf(d, now);
        const split = splitOf(d, now);
        const lead = leadOf(d, status, split);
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
                  : null;
        const fmt = (q: bigint) => formatAmount(q, decimals);
        return (
          <li key={id} className="relative flex flex-col gap-3.5 rounded-3xl bg-surface p-5 ring-border-strong transition-shadow hover:ring-1">
            <div className="flex items-center justify-between gap-2">
              <StatusPill status={status} />
              <span className="text-[12px] text-text-2">{d.kind.type === "clocked" ? rateOf(d) : payPeriodOf(d)}</span>
            </div>
            <StreamLink id={id} className="truncate text-[15px] font-semibold text-text underline-offset-2 after:absolute after:inset-0 after:rounded-3xl after:content-[''] hover:underline">
              {references[id] || shortHex(id)}
            </StreamLink>
            <div>
              <p className="mb-0.5 text-[12px] text-text-2">{copy.figures[lead]}</p>
              <p className={`text-[44px] leading-[0.95] font-extrabold tracking-[-0.045em] whitespace-nowrap ${leadTones[lead]}`}>
                <Amount quantity={split[lead]} decimals={decimals} fractionClass="text-[0.55em] opacity-60" />
              </p>
            </div>
            {lead !== "paid" && (
              <div className="grid grid-cols-2 gap-2 text-[12px] text-text-2">
                {lead === "accrued" && <Mini mark="vested" label={copy.figures.vested} value={fmt(split.vested)} />}
                <Mini mark="paid" label={copy.figures.paid} value={fmt(split.paid)} />
              </div>
            )}
            {next && (
              <div role="img" aria-label={copy.balance.through(next.pct, next.period, next.periods)} className="h-2 overflow-hidden rounded-[4px] bg-line">
                <b className="block h-full bg-vested" style={{ width: next.pct }} />
              </div>
            )}
            {note && <p className="mt-0.5 text-[13px] leading-[1.45] text-text">{note}</p>}
            {extra && <div className="relative z-10">{extra(escrow)}</div>}
          </li>
        );
      })}
    </ul>
  );
}
