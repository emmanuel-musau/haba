import {
  accrualTime,
  cancel,
  CLOCK_VALID_FOR_MS,
  clockIn,
  clockOut,
  constant,
  earned,
  type Escrow,
  history,
  payout,
  payoutDue,
  type StreamEvent,
  vested,
} from "haba-off-chain";
import { useState } from "react";

import { explorerTx, provider, readOptions, versions } from "../chain";
import { useChainNow } from "../clock";
import { copy } from "../copy";
import {
  assetInfo,
  formatAsset,
  formatClock,
  formatDate,
  formatDateTime,
  formatHours,
} from "../format";
import { heldBy } from "../outcome";
import { nextVesting, statementCsv } from "../statement";
import { sessionStart, statusOf } from "../status";
import { useTransaction } from "../transaction";
import type { Connected } from "../wallet";
import { Button } from "./States";
import { networkFeeLine, OutcomeList, TxPanel } from "./TxPanel";

const WARN_AFTER_MS = 23n * 3_600_000n;

function Tile({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-[20px] bg-bg px-4 py-3.5">
      <span
        className={`text-[13px] ${accent ? "text-accrued" : "text-text-2"}`}
      >
        {label}
      </span>
      <b
        className={`figures mt-1.5 block text-[26px] font-extrabold tracking-[-0.035em] ${accent ? "text-accrued" : ""}`}
      >
        {value}
      </b>
    </div>
  );
}

/** An hourly stream's session, worked time and the payee's clock in or clock out (D29). */
function Clock({
  escrow,
  connected,
  onDone,
}: {
  escrow: Escrow;
  connected: Connected;
  onDone(): void;
}) {
  const now = useChainNow();
  const tx = useTransaction(connected);
  const d = escrow.datum;
  if (d.kind.type !== "clocked") return null;
  const status = statusOf(d, now);
  if (status !== "clockedIn" && status !== "clockedOut") return null;
  const h = copy.incoming.hourly;
  const since = sessionStart(d, now);
  const cap = constant("max_session_ms");
  const session = since !== null && now > since ? now - since : 0n;
  const canClockOut = since !== null && now >= since;
  const canClockIn = since === null && now + BigInt(CLOCK_VALID_FOR_MS) < d.end;
  const worked = accrualTime(d, now);
  const minutesLeft = Number((cap - session + 59_999n) / 60_000n);
  return (
    <div className="flex flex-col gap-3.5">
      {since !== null && session >= WARN_AFTER_MS && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[20px] border-2 border-warning px-4 py-3.5 text-[15px] leading-[1.45]"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            aria-hidden="true"
            className="mt-px flex-none"
          >
            <path d="M10 2 L19 18 H1 Z" className="fill-warning" />
            <path
              d="M10 8v5M10 14.6v1.2"
              stroke="currentColor"
              className="text-ink"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          <span>{h.minutesLeft(minutesLeft)}</span>
        </div>
      )}
      {since !== null && (
        <div className="flex flex-col gap-3 rounded-[28px] bg-periwinkle px-5 pt-[18px] pb-5 text-ink">
          <span className="self-start rounded-pill bg-ink px-3 py-1.5 text-[13px] text-paper">
            {h.thisSession}
          </span>
          <p className="figures text-[66px] leading-[0.9] font-extrabold tracking-[-0.05em] whitespace-nowrap">
            {formatClock(session)}
          </p>
          <div
            role="img"
            aria-label={`${formatHours(session)} / 24 h`}
            className="h-2 overflow-hidden rounded-[4px] bg-[#8f93d6]"
          >
            <b
              className="block h-full bg-ink"
              style={{ width: `${Number((session * 1000n) / cap) / 10}%` }}
            />
          </div>
          <p className="text-[14px] text-on-panel">{h.sessionLimit}</p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Tile label={h.workedTime} value={formatHours(worked)} />
        {since !== null ? (
          <Tile
            label={h.accruedSession}
            value={formatAsset(earned(d, now) - earned(d, since), d.asset)}
            accent
          />
        ) : (
          <Tile
            label={h.hoursRemaining}
            value={formatHours(d.kind.workMs - worked)}
          />
        )}
      </div>
      {(tx.state.step === "idle" || tx.state.step === "failed") &&
        since !== null &&
        !canClockOut && (
          <p className="text-small text-text-2">
            {copy.rejections.tooEarly(formatDateTime(since))}
          </p>
        )}
      {(tx.state.step === "idle" || tx.state.step === "failed") &&
        (canClockIn || canClockOut) && (
          <button
            type="button"
            onClick={() =>
              void tx
                .run((chain) =>
                  (since === null ? clockIn : clockOut)(chain, escrow.utxo, {
                    versions,
                  }),
                )
                .then((ok) => ok && onDone())
            }
            className={`h-16 rounded-pill text-[19px] font-bold text-ink transition-opacity hover:opacity-90 ${since === null ? "bg-periwinkle" : "bg-paper"}`}
          >
            {since === null ? h.clockIn : h.clockOut}
          </button>
        )}
      {since === null && (
        <p className="text-[13px] leading-[1.45] text-text-2">
          {copy.rejections.clockInWindow(
            formatDate(d.start),
            formatDate(d.end),
          )}
        </p>
      )}
      <TxPanel
        state={tx.state}
        outcome={(built) => <OutcomeList lines={[networkFeeLine(built)]} />}
        onSign={tx.sign}
        onBack={tx.back}
        onClose={tx.reset}
      />
    </div>
  );
}

function Withdraw({
  escrow,
  connected,
  onDone,
}: {
  escrow: Escrow;
  connected: Connected;
  onDone(): void;
}) {
  const now = useChainNow();
  const tx = useTransaction(connected);
  const d = escrow.datum;
  const next = nextVesting(d, now);
  return (
    <div className="flex flex-col gap-3 rounded-inner bg-bg p-5">
      <p className="text-small">{copy.incoming.withdrawNow}</p>
      <p className="text-small text-text-2">{copy.incoming.collateral}</p>
      {(tx.state.step === "idle" || tx.state.step === "failed") &&
        (payoutDue(d, now) ? (
          <div>
            <Button
              onClick={() =>
                void tx
                  .run((chain) =>
                    payout(chain, [escrow.utxo], { versions }).then(
                      ({ txHashes }) => {
                        if (txHashes.length === 0)
                          throw new Error(copy.incoming.nothingYet);
                      },
                    ),
                  )
                  .then((ok) => ok && onDone())
              }
            >
              {`${copy.incoming.withdraw} ${formatAsset(vested(d, now) - d.paid, d.asset)} · ${copy.create.reviewAndSign}`}
            </Button>
          </div>
        ) : (
          <p className="text-small font-semibold">
            {next
              ? copy.rejections.nothingVested(next.amount, next.date)
              : copy.incoming.nothingYet}
          </p>
        ))}
      <TxPanel
        state={tx.state}
        outcome={(built) => (
          <OutcomeList
            lines={[
              {
                label: copy.incoming.youReceive,
                value: formatAsset(
                  heldBy(built, "payee", d.asset).asset,
                  d.asset,
                ),
              },
              networkFeeLine(built),
            ]}
          />
        )}
        onSign={tx.sign}
        onBack={tx.back}
        onClose={tx.reset}
      />
    </div>
  );
}

function Cancel({
  escrow,
  connected,
  onClose,
  onCancelled,
}: {
  escrow: Escrow;
  connected: Connected;
  onClose(): void;
  onCancelled(txHash: string): void;
}) {
  const now = useChainNow();
  const tx = useTransaction(connected);
  const d = escrow.datum;
  return (
    <div className="flex flex-col gap-3 rounded-inner bg-bg p-5">
      {(tx.state.step === "idle" || tx.state.step === "failed") && (
        <>
          <p className="text-small">
            {copy.incoming.cancelStream(
              formatAsset(earned(d, now) - d.paid, d.asset),
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="dangerSign"
              onClick={() =>
                void tx.run((chain) =>
                  cancel(chain, escrow.utxo, { versions }).then(onCancelled),
                )
              }
            >
              {copy.create.reviewAndSign}
            </Button>
            <Button variant="quiet" onClick={onClose}>
              {copy.outgoing.keepStream}
            </Button>
          </div>
        </>
      )}
      <TxPanel
        state={tx.state}
        outcome={(built) => (
          <OutcomeList
            lines={[
              {
                label: copy.incoming.youReceive,
                value: formatAsset(
                  heldBy(built, "payee", d.asset).asset,
                  d.asset,
                ),
              },
              networkFeeLine(built),
            ]}
          />
        )}
        onSign={tx.sign}
        onBack={tx.back}
        onClose={() => (tx.state.step === "confirmed" ? onClose() : tx.reset())}
      />
    </div>
  );
}

function Payouts({ escrow }: { escrow: Escrow }) {
  const [events, setEvents] = useState<StreamEvent[] | "failed" | null>(null);
  const { decimals } = assetInfo(escrow.datum.asset);
  const load = () => {
    setEvents(null);
    history(provider, escrow.id, readOptions).then(setEvents, () =>
      setEvents("failed"),
    );
  };
  if (events === null) {
    return (
      <Button variant="quiet" onClick={load}>
        {copy.incoming.payouts}
      </Button>
    );
  }
  if (events === "failed")
    return (
      <p className="text-small text-danger">{copy.incoming.historyFailed}</p>
    );
  const paid = events.filter((e) => e.received > 0n);
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([statementCsv(events, decimals)], { type: "text/csv" }),
    );
    Object.assign(document.createElement("a"), {
      href: url,
      download: `statement-${escrow.id.slice(0, 8)}.csv`,
    }).click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="flex w-full flex-col gap-3">
      <h3 className="text-small font-extrabold">{copy.incoming.payouts}</h3>
      {paid.length === 0 ? (
        <p className="text-small text-text-2">{copy.incoming.noPayouts}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border-strong/30">
          {paid.map((e) => (
            <li
              key={e.txHash}
              className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-small"
            >
              <a
                className="underline"
                href={explorerTx(e.txHash)}
                target="_blank"
                rel="noreferrer"
              >
                {formatDateTime(BigInt(e.time))}
              </a>
              <span className="figures font-semibold">
                {formatAsset(e.received, escrow.datum.asset)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button variant="quiet" onClick={download}>
          {copy.incoming.statement}
        </Button>
      </div>
    </div>
  );
}

/** A payee's automatic payout note, withdraw, payouts, statement and cancel for one stream. */
export function PayeeStream({
  escrow,
  connected,
  onChanged,
  onCancelled,
}: {
  escrow: Escrow;
  connected: Connected;
  onChanged(): void;
  onCancelled(txHash: string): void;
}) {
  const [open, setOpen] = useState<"withdraw" | "cancel" | null>(null);
  const toggle = (panel: "withdraw" | "cancel") =>
    setOpen((o) => (o === panel ? null : panel));
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3.5">
      <Clock escrow={escrow} connected={connected} onDone={onChanged} />
      <p className="text-small text-text-2">{copy.incoming.automatic}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="quiet" onClick={() => toggle("withdraw")}>
          {copy.incoming.withdraw}
        </Button>
        <Payouts escrow={escrow} />
        <Button variant="quiet" onClick={() => toggle("cancel")}>
          {copy.incoming.cancelButton}
        </Button>
      </div>
      {open === "withdraw" && (
        <Withdraw escrow={escrow} connected={connected} onDone={onChanged} />
      )}
      {open === "cancel" && (
        <Cancel
          escrow={escrow}
          connected={connected}
          onClose={() => setOpen(null)}
          onCancelled={onCancelled}
        />
      )}
    </div>
  );
}
