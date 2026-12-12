import { earned, type PaymentStreamDatum, vested } from "haba-off-chain";
import type { ReactNode } from "react";

import { copy } from "../copy";
import { assetInfo, formatAmount, formatDate } from "../format";
import { nextVesting } from "../statement";
import type { Status } from "../status";
import { MONTH_MS } from "../terms";
import { Amount } from "./Amount";

export type Figures = { accrued: bigint; vested: bigint; paid: bigint };
export type Payout = { time: bigint; paid: bigint };

type FigureName = "accrued" | "vested" | "paid" | "payable";

/** The shape that stands for each figure next to its colour: a rising line, a step, a check in a disc, an open square. */
export function FigureGlyph({ figure, size = 16, tone }: { figure: FigureName; size?: number; tone: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={`shrink-0 ${tone}`}>
      {figure === "accrued" && <path d="M1 12 L6 7 L9 10 L15 3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
      {figure === "vested" && <path d="M1 13 H5 V9 H9 V5 H15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />}
      {figure === "paid" && (
        <>
          <circle cx="8" cy="8" r="6" fill="currentColor" />
          <path d="M5.5 8.2 L7.3 10 L10.7 6" fill="none" stroke="var(--color-ink)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {figure === "payable" && <rect x="2.5" y="2.5" width="11" height="11" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />}
    </svg>
  );
}

const statusGlyphs: Record<Status, string> = {
  active: "M6 1a5 5 0 1 0 0 10A5 5 0 0 0 6 1z",
  paused: "M2 1h3v10H2zM7 1h3v10H7z",
  clockedIn: "M3 1l7 5-7 5z",
  clockedOut: "M2 2h8v8H2z",
  scheduled: "M6 1a5 5 0 1 0 0 10A5 5 0 0 0 6 1zm0 2a3 3 0 1 1 0 6A3 3 0 0 1 6 3z",
  ended: "M1.5 6.2l1.4-1.4 2 2 4.2-4.2 1.4 1.4-5.6 5.6z",
  cancelled: "M2.4 1l3.6 3.6L9.6 1 11 2.4 7.4 6 11 9.6 9.6 11 6 7.4 2.4 11 1 9.6 4.6 6 1 2.4z",
};

const statusTones: Record<Status, string> = {
  active: "text-accrued",
  paused: "text-warning",
  clockedIn: "text-vested",
  clockedOut: "text-text-2",
  scheduled: "text-text",
  ended: "text-paid",
  cancelled: "text-danger",
};

/** A stream's status as a glyph and label; `onPanel` draws it in ink for the accrued panel. */
export function StatusPill({ status, onPanel = false }: { status: Status; onPanel?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-[7px] rounded-pill ${
        onPanel
          ? "border-[1.5px] border-ink py-[5px] pr-[13px] pl-2.5 text-[14px] font-semibold text-ink"
          : "border border-border-strong py-[5px] pr-3 pl-[9px] text-[13px]"
      }`}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={onPanel ? "text-ink" : statusTones[status]}>
        <path d={statusGlyphs[status]} fill="currentColor" fillRule="evenodd" />
      </svg>
      {copy.status[status]}
    </span>
  );
}

/** The accrued panel: the real-time balance to four decimals, the stream's status and a sentence under it. */
export function Hero({ figures, datum, status, children }: { figures: Figures; datum: PaymentStreamDatum; status: Status; children: ReactNode }) {
  const { ticker, decimals } = assetInfo(datum.asset);
  const label = `${formatAmount(figures.accrued, decimals, 4)} ${ticker} ${copy.figures.accrued.toLowerCase()}`;
  return (
    <div className="flex flex-col gap-3 rounded-panel bg-powder px-5 pt-[18px] pb-5 text-ink sm:gap-5 sm:px-7 sm:pt-6 sm:pb-[26px]">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-[7px] rounded-pill bg-ink py-1.5 pr-[13px] pl-[9px] text-[13px] text-[#f1f3f8] sm:gap-2 sm:py-[7px] sm:pr-3.5 sm:pl-2.5 sm:text-[14px]">
          <FigureGlyph figure="accrued" tone="text-powder" />
          {copy.figures.accrued}
        </span>
        <StatusPill status={status} onPanel />
      </div>
      <p aria-label={label} className="flex items-baseline gap-3 whitespace-nowrap sm:gap-3.5">
        <span aria-hidden className="text-[58px] leading-[0.9] font-extrabold tracking-[-0.05em] sm:text-[clamp(72px,8.5vw,128px)]">
          <Amount quantity={figures.accrued} decimals={decimals} places={Math.min(4, decimals)} fractionClass="text-[0.5em]" />
        </span>
        <span aria-hidden className="text-[15px] font-semibold sm:text-[20px]">
          {ticker}
        </span>
      </p>
      <p className="text-[14px] leading-[1.45] text-on-panel sm:text-[16px]">{children}</p>
    </div>
  );
}

const tiles: { figure: Exclude<FigureName, "accrued">; panel: string; caption: string }[] = [
  { figure: "vested", panel: "bg-periwinkle", caption: "text-[#2f3552]" },
  { figure: "paid", panel: "bg-sand", caption: "text-[#3f2e22]" },
  { figure: "payable", panel: "border-2 border-payable-edge bg-payable-tile", caption: "text-on-panel" },
];

/** The vested, paid and payable now tiles, each with its colour, glyph, label and a caption on wider screens. */
export function Tiles({ figures, decimals, captions }: { figures: Figures; decimals: number; captions: Record<"vested" | "paid" | "payable", string> }) {
  const values = { vested: figures.vested, paid: figures.paid, payable: figures.vested - figures.paid };
  const labels = { vested: copy.figures.vested, paid: copy.figures.paid, payable: copy.figures.payableNow };
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-4">
      {tiles.map(({ figure, panel, caption }) => (
        <div
          key={figure}
          className={`flex min-h-[92px] flex-col gap-3.5 rounded-[20px] p-3 pb-3.5 text-ink sm:gap-[30px] sm:rounded-panel sm:px-[22px] sm:py-5 ${panel} ${
            figure === "payable" ? "p-2.5 pb-3 sm:px-5 sm:py-[18px]" : ""
          }`}
        >
          <span className="flex items-center gap-[5px] self-start text-[13px] font-semibold sm:gap-[7px] sm:rounded-pill sm:bg-ink sm:py-1.5 sm:pr-[13px] sm:pl-[9px] sm:font-normal sm:text-[#f1f3f8]">
            <FigureGlyph
              figure={figure}
              size={14}
              tone={figure === "vested" ? "text-ink sm:text-periwinkle" : figure === "paid" ? "text-ink sm:text-sand" : "text-ink sm:text-paper"}
            />
            {labels[figure]}
          </span>
          <div>
            <p className="text-[25px] leading-none font-extrabold tracking-[-0.04em] sm:text-[52px] sm:leading-[0.95] sm:tracking-[-0.045em]">
              <Amount quantity={values[figure]} decimals={decimals} fractionClass="text-[0.6em] sm:text-[0.58em]" />
            </p>
            <p className={`mt-2 hidden text-[14px] leading-[1.4] sm:block ${caption}`}>{captions[figure]}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The next vesting amount and date with one segment per pay period, or nothing when the stream does not vest on dates. */
export function NextVesting({ datum, now }: { datum: PaymentStreamDatum; now: bigint }) {
  const next = nextVesting(datum, now);
  if (!next) return null;
  const through = copy.balance.through(next.pct, next.period, next.periods);
  const segments = next.periods <= 60;
  return (
    <div className="flex flex-col gap-[9px] rounded-[20px] bg-surface px-4 py-3.5 sm:gap-3.5 sm:rounded-panel sm:px-7 sm:py-[22px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[15px] leading-[1.35] font-semibold sm:text-title-m sm:font-extrabold">{copy.balance.nextVesting(next.amount, next.date)}</h2>
        <span className="hidden text-[14px] text-text-2 sm:inline">{through}</span>
      </div>
      <div aria-hidden className={`h-2 overflow-hidden rounded-[4px] bg-line ${segments ? "sm:hidden" : ""}`}>
        <b className="block h-full bg-vested" style={{ width: next.pct }} />
      </div>
      {segments && (
        <div aria-hidden className="hidden gap-1 sm:grid" style={{ gridTemplateColumns: `repeat(${next.periods}, minmax(0, 1fr))` }}>
          {Array.from({ length: next.periods }, (_, i) => (
            <i key={i} className="block h-3 overflow-hidden rounded-md bg-line">
              {i + 1 < next.period && <b className="block h-full bg-vested" />}
              {i + 1 === next.period && <b className="block h-full bg-vested" style={{ width: next.pct }} />}
            </i>
          ))}
        </div>
      )}
      <p className="text-[13px] text-text-2 sm:hidden">{through}</p>
      {datum.payPeriod === MONTH_MS && <p className="hidden text-[13px] leading-[1.45] text-text-3 sm:block">{copy.create.monthlyNote}</p>}
    </div>
  );
}

const W = { left: 50, right: 520, top: 20, bottom: 250 };
const monthYear = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric" });
const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/** Accrued as a straight line, vested as one step per pay period, a dot per payout and today's point, over the whole stream. */
export function StreamChart({ datum, now, payouts, live }: { datum: PaymentStreamDatum; now: bigint; payouts: Payout[]; live: boolean }) {
  const { ticker, decimals } = assetInfo(datum.asset);
  const total = datum.asset.total;
  const start = datum.start;
  const end = datum.end + datum.pausedFor;
  const span = Number(end - start);
  const x = (t: bigint) => W.left + (Math.min(Math.max(Number(t - start), 0), span) / span) * (W.right - W.left);
  const y = (q: bigint) => W.bottom - (Number(q) / Number(total)) * (W.bottom - W.top);
  const periods = (datum.end - datum.start) / datum.payPeriod;
  const stepped = periods <= 60n;
  let steps = `M${W.left} ${W.bottom}`;
  if (stepped) {
    for (let i = 1n; i <= periods; i++) {
      const t = start + i * datum.payPeriod;
      steps += ` H${x(t).toFixed(2)} V${y((total * i) / periods).toFixed(2)}`;
    }
  } else steps += ` L${W.right} ${W.top}`;
  const ticks = [0n, 1n, 2n, 3n, 4n].map((i) => (total * i) / 4n);
  const accruedNow = earned(datum, now);
  const vestedNow = vested(datum, now);
  const paidNow = payouts.at(-1)?.paid ?? 0n;
  const day = Number((now - start) / 86_400_000n) + 1;
  const nowX = x(now);
  const tipLeft = nowX + 14 + 236 > W.right ? nowX - 14 - 236 : nowX + 14;
  const fmt = (q: bigint) => formatAmount(q, decimals);
  const summary: [string, bigint][] = [
    [copy.balance.accruedOn(day), accruedNow],
    [copy.figures.vested, vestedNow],
    [copy.figures.paid, datum.paid],
    [copy.balance.payableNow, vestedNow - datum.paid],
    [copy.balance.paidOnCancel, accruedNow - datum.paid],
  ];

  return (
    <div className="flex flex-col gap-3.5 rounded-panel bg-surface px-7 py-[26px]">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-[26px] leading-tight font-extrabold tracking-[-0.03em]">{copy.balance.chartTitle}</h2>
        <span className="text-[14px] text-text-2">{ticker}</span>
      </div>
      <svg viewBox="0 0 540 300" role="img" aria-label={copy.balance.chartLabel(periods, fmt(total))} className="block h-auto w-full">
        <g className="stroke-line" strokeWidth="1">
          <path d={ticks.map((q) => `M${W.left} ${y(q)}H${W.right}`).join("")} />
        </g>
        <g fontSize="12" className="fill-text-2" textAnchor="end">
          {ticks.map((q) => (
            <text key={String(q)} x="42" y={y(q) + 4}>
              {formatAmount(q, decimals, 0)}
            </text>
          ))}
        </g>
        <g fontSize="12" className="fill-text-2" textAnchor="middle">
          <text x={W.left} y="274">
            {dayMonth.format(new Date(Number(start)))}
          </text>
          <text x={(W.left + W.right) / 2} y="274">
            {monthYear.format(new Date(Number(start + (end - start) / 2n)))}
          </text>
          <text x={W.right} y="274" textAnchor="end">
            {monthYear.format(new Date(Number(end)))}
          </text>
        </g>
        <path d={steps} fill="none" className="stroke-vested" strokeWidth="2.5" strokeLinejoin="round" />
        <path d={`M${W.left} ${W.bottom} L${W.right} ${W.top}`} fill="none" className="stroke-accrued" strokeWidth="1.5" />
        {payouts.map((p) => (
          <circle key={String(p.time)} cx={x(p.time)} cy={y(p.paid)} r="6" className="fill-paid" />
        ))}
        {live && (
          <>
            <path d={`M${nowX} ${W.top} V${W.bottom}`} className="stroke-text" strokeWidth="1" strokeDasharray="3 4" />
            <circle cx={nowX} cy={y(accruedNow)} r="5" className="fill-accrued stroke-surface" strokeWidth="2" />
            <g>
              <rect x={tipLeft} y={y(accruedNow) - 26} width="236" height="40" rx="10" className="fill-bg stroke-border-strong" />
              <text x={tipLeft + 10} y={y(accruedNow) - 10} fontSize="12" className="fill-text-2">
                {copy.balance.today(day)}
              </text>
              <text x={tipLeft + 10} y={y(accruedNow) + 6} fontSize="13" fontWeight="600" className="fill-text">
                {copy.balance.point(fmt(accruedNow), fmt(paidNow))}
              </text>
            </g>
          </>
        )}
      </svg>
      <div className="flex flex-wrap gap-[22px] text-[13px] text-text-2">
        <span className="inline-flex items-center gap-2">
          <svg width="26" height="10" aria-hidden="true">
            <path d="M1 8 L25 2" className="stroke-accrued" strokeWidth="2" />
          </svg>
          {copy.balance.legend.accrued}
        </span>
        <span className="inline-flex items-center gap-2">
          <svg width="26" height="10" aria-hidden="true">
            <path d="M1 8 H10 V3 H25" fill="none" className="stroke-vested" strokeWidth="2.5" />
          </svg>
          {copy.balance.legend.vested}
        </span>
        <span className="inline-flex items-center gap-2">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="7" className="fill-paid" />
          </svg>
          {copy.balance.legend.paid}
        </span>
      </div>
      {live && (
        <div className="grid grid-cols-[1fr_auto] gap-x-5 gap-y-1.5 border-t border-line pt-3.5 text-[15px]">
          {summary.map(([label, q]) => [
            <span key={label} className="text-text-2">
              {label}
            </span>,
            <span key={`${label}-v`} className="figures text-right font-semibold">
              {fmt(q)}
            </span>,
          ])}
        </div>
      )}
    </div>
  );
}

/** The real-time balance of one stream: the accrued panel, the three tiles, the next vesting and the chart. */
export function RealtimeBalance({
  datum,
  figures,
  status,
  now,
  payouts,
  live,
  note,
}: {
  datum: PaymentStreamDatum;
  figures: Figures;
  status: Status;
  now: bigint;
  payouts: Payout[];
  live: boolean;
  note: string | null;
}) {
  const { ticker, decimals } = assetInfo(datum.asset);
  const lastPayout = payouts.at(-1);
  const periods = (datum.end - datum.start) / datum.payPeriod;
  const done = periods === 0n ? 0n : (vested(datum, now) * periods) / datum.asset.total;
  const [before, amount, after] = copy.balance.cancelNow(`${formatAmount(figures.accrued - figures.paid, decimals)} ${ticker}`);
  const captions = {
    vested:
      datum.payPeriod === 1000n || datum.kind.type === "clocked" ? copy.balance.vestsWithAccrued : copy.balance.periodsComplete(Number(done), Number(periods)),
    paid: lastPayout ? copy.balance.sentOn(formatDate(lastPayout.time)) : copy.balance.nothingPaid,
    payable: figures.vested > figures.paid ? copy.balance.payableNext : copy.balance.nothingPayable,
  };
  return (
    <section className="grid items-stretch gap-[14px] sm:gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-[14px] sm:gap-4">
        <Hero figures={figures} datum={datum} status={status}>
          {note ?? (
            <>
              {before}
              <b className="font-bold text-ink">{amount}</b>
              {after}
            </>
          )}
        </Hero>
        <Tiles figures={figures} decimals={decimals} captions={captions} />
        {live && <NextVesting datum={datum} now={now} />}
      </div>
      {datum.kind.type !== "clocked" && (
        <div className="hidden sm:block">
          <StreamChart datum={datum} now={now} payouts={payouts} live={live} />
        </div>
      )}
    </section>
  );
}
