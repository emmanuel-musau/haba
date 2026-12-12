import {
  earned,
  history,
  type PaymentStreamDatum,
  sameCredential,
  type StreamEvent,
  vested,
} from "haba-off-chain";
import { type ReactNode, useEffect, useState } from "react";

import { explorerTx, provider, readOptions } from "../chain";
import { useChainNow } from "../clock";
import { copy } from "../copy";
import {
  assetInfo,
  formatAmount,
  formatDate,
  formatDateTime,
  shortAddress,
  shortHex,
} from "../format";
import { type Status, statusOf } from "../status";
import { useReferences } from "../streams";
import { credentialOf, DAY_MS, payPeriodOf, rateOf } from "../terms";
import { RealtimeBalance } from "./Balance";
import { Button, Message, Skeleton } from "./States";

const isStreamId = (id: string) => /^[0-9a-f]{64}$/.test(id);

/** Who submitted a transaction: the payer, guardian or payee when the address that paid for it is theirs, otherwise the address. */
function submitter(address: string | null, d: PaymentStreamDatum): string {
  if (address === null) return "";
  const credential = credentialOf(address);
  if (sameCredential(d.payer, credential)) return copy.publicPage.payer;
  if (sameCredential(d.guardian, credential)) return copy.publicPage.guardian;
  if (sameCredential(credentialOf(d.payee), credential))
    return copy.publicPage.payee;
  return shortAddress(address);
}

/** What an event moved: the total at create, the funds added, or what the payee received. */
function amountOf(e: StreamEvent, before: PaymentStreamDatum | null): bigint {
  if (e.action === "Create") return e.datum!.asset.total;
  if (e.action === "TopUp") return e.datum!.asset.total - before!.asset.total;
  return e.received;
}

function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const write = (text: string) =>
    navigator.clipboard
      .writeText(text)
      .then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)));
  return [copied, write];
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, write] = useCopied();
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => write(text)}
      className="h-11 shrink-0 rounded-pill border border-border-strong px-3.5 text-[13px] sm:h-8 sm:px-3"
    >
      {copied ? copy.everywhere.copied : copy.publicPage.copy}
    </button>
  );
}

const linkButton =
  "inline-flex h-11 flex-1 items-center justify-center rounded-pill border border-border-strong px-5 text-[14px] sm:h-12 sm:flex-none sm:text-[15px]";

function Header({ id, createTx }: { id: string; createTx: string }) {
  const reference = useReferences([id])[id];
  const [copied, write] = useCopied();
  return (
    <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
      <div className="flex flex-col gap-2 sm:gap-3">
        <span className="text-[13px] text-text-2 sm:text-[14px]">
          {copy.publicPage.title}
        </span>
        <h1 className="text-title-l font-extrabold">
          {reference || shortHex(id)}
        </h1>
      </div>
      <div className="flex gap-2 sm:gap-2.5">
        <button
          type="button"
          onClick={() => write(location.href)}
          className={linkButton}
        >
          {copied ? copy.everywhere.copied : copy.everywhere.copyLink}
        </button>
        <a
          href={explorerTx(createTx)}
          target="_blank"
          rel="noreferrer"
          className={linkButton}
        >
          {copy.everywhere.viewOnExplorer}
        </a>
      </div>
    </header>
  );
}

function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="border-t border-line pt-[11px] text-[13px] text-text-3 sm:py-[11px] sm:text-[15px]">
        {label}
      </dt>
      <dd className="pb-[11px] sm:border-t sm:border-line sm:pt-[11px]">
        {children}
      </dd>
    </>
  );
}

function Address({ address, role }: { address: string; role: string }) {
  return (
    <span className="flex items-center justify-between gap-2">
      <span className="figures" title={address}>
        {shortAddress(address)}
      </span>
      <CopyButton text={address} label={copy.publicPage.copyAddress(role)} />
    </span>
  );
}

function About({ datum }: { datum: PaymentStreamDatum }) {
  const guardian = datum.guardian;
  return (
    <section className="flex flex-col gap-0.5 rounded-3xl bg-surface p-5 sm:gap-1.5 sm:rounded-panel sm:px-7 sm:py-[26px]">
      <h2 className="mb-2 text-[24px] font-extrabold tracking-[-0.035em] sm:text-[26px] sm:tracking-[-0.03em]">
        {copy.publicPage.about}
      </h2>
      <dl className="grid grid-cols-1 text-[15px] leading-[1.4] sm:grid-cols-[130px_1fr]">
        <Term label={copy.publicPage.payer}>
          <Address address={datum.refundTo} role={copy.publicPage.payer} />
        </Term>
        <Term label={copy.publicPage.payee}>
          <Address address={datum.payee} role={copy.publicPage.payee} />
        </Term>
        <Term label={copy.publicPage.guardian}>
          {guardian === null
            ? ""
            : sameCredential(datum.payer, guardian)
              ? copy.publicPage.thePayer
              : shortHex(guardian.hash)}
        </Term>
        <Term label={copy.publicPage.asset}>
          {assetInfo(datum.asset).ticker}
        </Term>
        <Term label={copy.publicPage.payPeriod}>{payPeriodOf(datum)}</Term>
        <Term label={copy.publicPage.rate}>{rateOf(datum)}</Term>
        <Term label={copy.publicPage.started}>
          {formatDateTime(datum.start)}
        </Term>
        <Term label={copy.publicPage.ends}>
          {formatDateTime(datum.end + datum.pausedFor)}
        </Term>
      </dl>
    </section>
  );
}

function History({
  events,
  datums,
  last,
}: {
  events: StreamEvent[];
  datums: (PaymentStreamDatum | null)[];
  last: PaymentStreamDatum;
}) {
  const { decimals } = assetInfo(last.asset);
  const rows = events
    .map((e, i) => ({ e, amount: amountOf(e, datums[i - 1] ?? null) }))
    .reverse();
  const shown = (q: bigint) => (q > 0n ? formatAmount(q, decimals) : "");
  const h = copy.publicPage.history;
  const th = "pr-3 pb-2.5 text-left text-[13px] font-medium text-text-3";
  const td = "border-t border-line py-[13px] pr-3 align-top";
  const link = (txHash: string, className: string) => (
    <a
      className={`text-focus underline hover:text-text ${className}`}
      href={explorerTx(txHash)}
      target="_blank"
      rel="noreferrer"
    >
      {copy.everywhere.viewOnExplorer}
    </a>
  );
  return (
    <section
      aria-label={copy.publicPage.historyTitle}
      className="flex flex-col rounded-3xl bg-surface p-5 sm:rounded-panel sm:px-7 sm:pt-[26px] sm:pb-3.5"
    >
      <h2 className="mb-2 text-[24px] font-extrabold tracking-[-0.035em] sm:mb-3 sm:text-[26px] sm:tracking-[-0.03em]">
        {copy.publicPage.historyTitle}
      </h2>
      <ul className="sm:hidden">
        {rows.map(({ e, amount }) => (
          <li
            key={e.txHash}
            className="flex justify-between gap-3 border-t border-line py-3 text-[15px] leading-[1.35]"
          >
            <span>
              {copy.publicPage.events[e.action]}
              <br />
              <span className="text-[13px] text-text-3">
                {formatDateTime(BigInt(e.time))} ·{" "}
                {submitter(e.submittedBy, last)}
              </span>
            </span>
            <span className="text-right">
              <b className="figures font-semibold">{shown(amount)}</b>
              <br />
              {link(e.txHash, "text-[13px]")}
            </span>
          </li>
        ))}
      </ul>
      <table className="hidden w-full border-collapse text-[15px] sm:table">
        <thead>
          <tr>
            <th scope="col" className={th}>
              {h.when}
            </th>
            <th scope="col" className={th}>
              {h.what}
            </th>
            <th scope="col" className={`${th} pr-7 text-right`}>
              {h.amount}
            </th>
            <th scope="col" className={th}>
              {h.submittedBy}
            </th>
            <th scope="col" className={th}>
              {h.link}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ e, amount }) => (
            <tr key={e.txHash}>
              <td className={`${td} whitespace-nowrap`}>
                {formatDateTime(BigInt(e.time))}
              </td>
              <td className={td}>{copy.publicPage.events[e.action]}</td>
              <td className={`${td} figures pr-7 text-right font-semibold`}>
                {shown(amount)}
              </td>
              <td className={`${td} figures`}>
                {submitter(e.submittedBy, last)}
              </td>
              <td className={td}>{link(e.txHash, "")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Notices() {
  const t = copy.publicPage.noticeTitles;
  const notices = [
    [t.chain, copy.publicPage.noServer],
    [t.public, copy.publicPage.public],
    [t.audit, copy.publicPage.notAudited],
  ];
  return (
    <section
      aria-label={copy.publicPage.title}
      className="grid gap-3 rounded-3xl bg-text p-5 text-bg sm:grid-cols-3 sm:gap-8 sm:rounded-panel sm:px-8 sm:py-7"
    >
      {notices.map(([title, body]) => (
        <div key={title}>
          <h3 className="mb-2 hidden text-[22px] font-extrabold tracking-[-0.03em] sm:block">
            {title}
          </h3>
          <p className="text-[15px] leading-normal opacity-75">
            <b className="font-semibold sm:hidden">{title}. </b>
            {body}
          </p>
        </div>
      ))}
    </section>
  );
}

function Stream({ id, events }: { id: string; events: StreamEvent[] }) {
  const now = useChainNow();
  const datums = events.map((e) => e.datum);
  const last = datums.findLast((d) => d !== null)!;
  const open = events.at(-1)!.datum !== null;
  const live = open ? statusOf(last, now) : null;
  const status: Status =
    live ?? (events.at(-1)!.action === "Cancel" ? "cancelled" : "ended");
  let running = 0n;
  const payouts = events.flatMap((e) =>
    e.received > 0n
      ? [{ time: BigInt(e.time), paid: (running += e.received) }]
      : [],
  );
  const figures = open
    ? { accrued: earned(last, now), vested: vested(last, now), paid: last.paid }
    : { accrued: running, vested: running, paid: running };
  const closedOn = formatDate(BigInt(events.at(-1)!.time));
  const note =
    status === "paused"
      ? copy.states.paused(formatDate(last.pausedAt!))
      : status === "scheduled"
        ? copy.states.scheduled(
            formatDate(last.start),
            Number((last.start - now + DAY_MS - 1n) / DAY_MS),
          )
        : status === "cancelled"
          ? copy.balance.cancelledOn(closedOn)
          : status === "ended"
            ? copy.states.ended(closedOn, payouts.length)
            : null;

  return (
    <>
      <Header id={id} createTx={events[0]!.txHash} />
      <RealtimeBalance
        datum={last}
        figures={figures}
        status={status}
        now={now}
        payouts={payouts}
        live={live !== null && live !== "ended"}
        note={note}
      />
      <div className="grid items-start gap-[14px] sm:gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <About datum={last} />
        <History events={events} datums={datums} last={last} />
      </div>
      <Notices />
    </>
  );
}

/** Payment stream `id`'s terms, figures and history, read from the chain with no wallet, open or closed. */
export function PublicStream({ id }: { id: string }) {
  const [events, setEvents] = useState<StreamEvent[] | "failed" | null>(null);
  const load = () => {
    setEvents(null);
    if (isStreamId(id))
      history(provider, id, readOptions).then(setEvents, () =>
        setEvents("failed"),
      );
  };
  useEffect(load, [id]);

  if (!isStreamId(id)) return <Message title={copy.publicPage.notFound} />;
  if (events === null) return <Skeleton />;
  if (events === "failed")
    return (
      <Message
        title={copy.publicPage.loadFailed}
        action={<Button onClick={load}>{copy.everywhere.tryAgain}</Button>}
      />
    );
  if (events.length === 0) return <Message title={copy.publicPage.notFound} />;
  return <Stream id={id} events={events} />;
}
