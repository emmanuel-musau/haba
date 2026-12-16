import {
  cancel,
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
import { assetInfo, formatAsset, formatDateTime } from "../format";
import { heldBy } from "../outcome";
import { nextVesting, statementCsv } from "../statement";
import { useTransaction } from "../transaction";
import type { Connected } from "../wallet";
import { Button } from "./States";
import { networkFeeLine, OutcomeList, TxPanel } from "./TxPanel";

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
