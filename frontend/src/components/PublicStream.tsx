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
  formatAsset,
  formatDate,
  formatDateTime,
  shortAddress,
  shortHex,
} from "../format";
import { nextVestingText, type Status, statusOf } from "../status";
import { credentialOf, DAY_MS, payPeriodOf, rateOf } from "../terms";
import { Button, Message, Skeleton } from "./States";
import { Figures } from "./StreamList";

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

function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-micro font-semibold text-text-3">{label}</dt>
      <dd className="text-small break-all">{children}</dd>
    </div>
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
  const { ticker, decimals } = assetInfo(last.asset);
  const paidOut = events.reduce((sum, e) => sum + e.received, 0n);
  const payouts = events.filter((e) => e.received > 0n).length;
  const closedAt = formatDate(BigInt(events.at(-1)!.time));
  const note =
    status === "paused"
      ? copy.states.paused(formatDate(last.pausedAt!))
      : status === "scheduled"
        ? copy.states.scheduled(
            formatDate(last.start),
            Number((last.start - now + DAY_MS - 1n) / DAY_MS),
          )
        : status === "ended" && !open
          ? copy.states.ended(closedAt, payouts)
          : null;

  return (
    <>
      <section className="flex flex-col gap-4 rounded-inner bg-surface p-6">
        <div className="flex flex-col gap-1">
          <span className="text-micro font-semibold text-text-3">
            {copy.publicPage.stream}
          </span>
          <span className="figures text-small font-semibold break-all">
            {id}
          </span>
          <span
            className={`text-small font-semibold ${status === "paused" ? "text-warning" : "text-text-2"}`}
          >
            {copy.status[status]} · {ticker}
          </span>
          {note && <p className="max-w-prose text-small text-text-2">{note}</p>}
        </div>
        <Figures
          figures={
            open
              ? {
                  accrued: earned(last, now),
                  vested: vested(last, now),
                  paid: last.paid,
                }
              : { accrued: paidOut, vested: paidOut, paid: paidOut }
          }
          decimals={decimals}
        />
      </section>

      <dl className="grid grid-cols-1 gap-4 rounded-inner bg-surface p-6 sm:grid-cols-2 lg:grid-cols-3">
        <Term label={copy.publicPage.payer}>
          <span className="figures">{last.refundTo}</span>
        </Term>
        <Term label={copy.publicPage.payee}>
          <span className="figures">{last.payee}</span>
        </Term>
        {last.guardian && (
          <Term label={copy.publicPage.guardian}>
            <span className="figures" title={last.guardian.hash}>
              {shortHex(last.guardian.hash)}
            </span>
          </Term>
        )}
        <Term label={copy.publicPage.asset}>{ticker}</Term>
        <Term label={copy.publicPage.payPeriod}>{payPeriodOf(last)}</Term>
        <Term label={copy.publicPage.rate}>{rateOf(last)}</Term>
        <Term label={copy.publicPage.started}>
          {formatDateTime(last.start)}
        </Term>
        <Term label={copy.publicPage.ends}>
          {formatDateTime(last.end + last.pausedFor)}
        </Term>
        {live && (
          <Term label={copy.publicPage.nextVesting}>
            {nextVestingText(last, live, now)}
          </Term>
        )}
      </dl>

      <section className="flex flex-col gap-3 rounded-inner bg-surface p-6">
        <ol className="flex flex-col divide-y divide-border-strong/30">
          <li className="hidden grid-cols-[10rem_1fr_10rem_10rem_8rem] gap-3 pb-2 text-micro font-semibold text-text-3 sm:grid">
            <span>{copy.publicPage.history.when}</span>
            <span>{copy.publicPage.history.what}</span>
            <span className="text-right">{copy.publicPage.history.amount}</span>
            <span>{copy.publicPage.history.submittedBy}</span>
            <span>{copy.publicPage.history.link}</span>
          </li>
          {events.map((e, i) => {
            const amount = amountOf(e, datums[i - 1] ?? null);
            return (
              <li
                key={e.txHash}
                className="grid grid-cols-2 gap-x-3 gap-y-1 py-3 text-small sm:grid-cols-[10rem_1fr_10rem_10rem_8rem]"
              >
                <span className="text-text-2">
                  {formatDateTime(BigInt(e.time))}
                </span>
                <span className="font-semibold max-sm:text-right">
                  {copy.publicPage.events[e.action]}
                </span>
                <span className="figures sm:text-right">
                  {amount > 0n ? formatAsset(amount, last.asset) : ""}
                </span>
                <span className="figures text-text-2 max-sm:text-right">
                  {submitter(e.submittedBy, last)}
                </span>
                <a
                  className="underline"
                  href={explorerTx(e.txHash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {copy.everywhere.viewOnExplorer}
                </a>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="flex max-w-prose flex-col gap-2 text-small text-text-2">
        <p>{copy.publicPage.noServer}</p>
        <p>{copy.publicPage.public}</p>
        <p>{copy.publicPage.notAudited}</p>
      </div>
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
