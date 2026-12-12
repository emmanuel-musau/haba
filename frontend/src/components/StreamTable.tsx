import type { BuiltTx } from "@meshsdk/core";
import {
  cancel,
  type Chain,
  earned,
  type Escrow,
  lovelaceOf,
  nextVestingDate,
  pause,
  resume,
  topUp,
  unitOf,
  vested,
} from "haba-off-chain";
import { type ReactNode, useState } from "react";

import { versions } from "../chain";
import { useChainNow } from "../clock";
import { copy } from "../copy";
import { assetInfo, formatAmount, formatAsset, formatDate, formatDateTime, parseAmount, shortAddress } from "../format";
import { boundsOf, heldBy } from "../outcome";
import { type Status, statusOf } from "../status";
import { useReferences } from "../streams";
import { DAY_MS, rateOf } from "../terms";
import { totalsByAsset } from "../totals";
import { useTransaction } from "../transaction";
import type { Connected } from "../wallet";
import { Amount } from "./Amount";
import { Choice, Field, inputClass } from "./Form";
import { Button } from "./States";
import { networkFeeLine, OutcomeList, TxPanel } from "./TxPanel";

type Action = "pause" | "resume" | "addFunds" | "cancel";
type Filter = keyof typeof copy.outgoing.filters;

const filterOf: Record<Exclude<Status, "cancelled">, Filter> = {
  active: "active",
  clockedIn: "active",
  clockedOut: "active",
  paused: "paused",
  scheduled: "scheduled",
  ended: "ended",
};

const days = (ms: bigint) => Number((ms * 10n) / DAY_MS) / 10;

/** The actions a payer has on a stream in its state. */
function actionsOf({ datum: d }: Escrow, status: Status): Action[] {
  const clocked = d.kind.type === "clocked";
  return [
    ...(status === "paused" && !clocked ? (["resume"] as const) : []),
    ...((clocked ? status === "clockedIn" : d.pausedAt === null && status !== "ended") ? (["pause"] as const) : []),
    ...(!clocked ? (["addFunds"] as const) : []),
    "cancel" as const,
  ];
}

/** The end that keeps a stream's rate when `add` is added: the length grows in proportion, rounded down so accrual never slows. */
const endAfterAdding = ({ start, end, asset }: Escrow["datum"], add: bigint) => start + ((end - start) * (asset.total + add)) / asset.total;

/** What an action does, at `upper` (or `lower` for resume) of the built transaction, or at `now` before it is built (D25). */
function actionOutcome(action: Action, escrow: Escrow, reference: string, add: bigint, now: bigint, built?: BuiltTx): ReactNode {
  const { datum: d } = escrow;
  const { isAda } = unitOf(d.asset);
  const { lower, upper } = built ? boundsOf(built) : { lower: now, upper: now };
  const payee = shortAddress(d.payee);
  let text: string;
  if (action === "pause") text = copy.outcome.pause(formatAsset(earned(d, upper), d.asset));
  else if (action === "resume") {
    const since = d.pausedAt! > d.start + d.pausedFor ? d.pausedAt! : d.start + d.pausedFor;
    text = copy.outcome.resume(payee, days(lower > since ? lower - since : 0n));
  } else if (action === "addFunds") {
    text = copy.outcome.addFunds(formatAsset(add, d.asset), reference || shortAddress(escrow.id), days(endAfterAdding(d, add) - d.end), payee);
  } else {
    const owed = earned(d, upper) - d.paid;
    const rest = d.asset.total - d.paid - owed;
    const refund = built ? heldBy(built, "refund", d.asset).lovelace : lovelaceOf(escrow.utxo);
    text = copy.outcome.cancel(payee, formatAsset(owed, d.asset), formatAsset(rest, d.asset), formatAmount(refund - (isAda ? rest : 0n), 6));
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-small">{text}</p>
      {built && <OutcomeList lines={[networkFeeLine(built)]} />}
    </div>
  );
}

const jobs: Record<Action, (chain: Chain, escrow: Escrow, add: bigint) => Promise<string>> = {
  pause: (chain, { utxo }) => pause(chain, utxo, { versions }),
  resume: (chain, { utxo }) => resume(chain, utxo, { versions }),
  addFunds: (chain, { utxo, datum }, add) => topUp(chain, utxo, { add, end: endAfterAdding(datum, add) }, { versions }),
  cancel: (chain, { utxo }) => cancel(chain, utxo, { versions }),
};

function ActionPanel({
  action,
  escrow,
  reference,
  connected,
  onClose,
  onDone,
}: {
  action: Action;
  escrow: Escrow;
  reference: string;
  connected: Connected;
  onClose(): void;
  onDone(): void;
}) {
  const now = useChainNow();
  const tx = useTransaction(connected);
  const [amount, setAmount] = useState("");
  const { decimals } = assetInfo(escrow.datum.asset);
  const add = action === "addFunds" ? parseAmount(amount, decimals) : 0n;
  const label = action === "addFunds" ? copy.outgoing.addFunds : copy.outgoing[action];

  return (
    <div className="flex flex-col gap-4 rounded-inner bg-bg p-5">
      {action === "addFunds" && (
        <Field label={copy.table.addAmount} problem={amount !== "" && add === null ? copy.checks.notAmount(decimals) : undefined}>
          {(p) => <input {...p} className={`${inputClass} max-w-xs`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
        </Field>
      )}
      {tx.state.step === "idle" && add !== null && actionOutcome(action, escrow, reference, add, now)}
      {(tx.state.step === "idle" || tx.state.step === "failed") && (
        <div className="flex flex-wrap gap-3">
          <Button
            variant={action === "cancel" ? "danger" : "primary"}
            disabled={add === null}
            onClick={() => void tx.run((chain) => jobs[action](chain, escrow, add ?? 0n)).then((ok) => ok && onDone())}
          >
            {`${label} · ${copy.create.reviewAndSign}`}
          </Button>
          <Button variant="quiet" onClick={onClose}>
            {action === "cancel" ? copy.outgoing.keepStream : copy.tx.back}
          </Button>
        </div>
      )}
      <TxPanel
        state={tx.state}
        outcome={(built) => actionOutcome(action, escrow, reference, add ?? 0n, now, built)}
        onSign={tx.sign}
        onBack={tx.back}
        onClose={() => (tx.state.step === "confirmed" ? onClose() : tx.reset())}
      />
    </div>
  );
}

function nextVesting(d: Escrow["datum"], status: Status, now: bigint) {
  if (status === "paused") return copy.outgoing.pausedSince(formatDate(d.pausedAt!));
  if (status === "ended") return copy.outgoing.donePaid(formatDate(d.end + d.pausedFor));
  if (d.payPeriod === 1000n || d.kind.type === "clocked") return copy.outgoing.asAccrued;
  const next = nextVestingDate(d, now);
  return next === null ? "" : formatDateTime(next);
}

const th = "px-3 py-2 text-left text-micro font-semibold text-text-3 whitespace-nowrap";
const td = "px-3 py-3 text-small align-top";
const figure = `${td} whitespace-nowrap text-right`;

/** The payer's outgoing payments: each stream's terms and live figures, its actions, and a totals row per asset. */
export function StreamTable({ streams, connected, onChanged }: { streams: Escrow[]; connected: Connected; onChanged(): void }) {
  const now = useChainNow();
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<{ id: string; action: Action } | null>(null);
  const references = useReferences(streams.map((s) => s.id));
  const withStatus = streams.map((e) => ({ escrow: e, status: statusOf(e.datum, now) }));
  const shown = withStatus.filter(({ status }) => filter === "all" || filterOf[status] === filter);
  const totals = totalsByAsset(
    shown.map(({ escrow }) => escrow.datum),
    now,
  );

  return (
    <section className="flex flex-col gap-4">
      <Choice
        label={copy.figures.status}
        hideLabel
        value={filter}
        onChange={setFilter}
        options={(Object.keys(copy.outgoing.filters) as Filter[]).map((f) => ({ value: f, label: copy.outgoing.filters[f] }))}
      />
      <div className="overflow-x-auto rounded-inner bg-surface">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-border-strong/40">
              <th className={th}>{copy.fields.payee}</th>
              <th className={th}>{copy.fields.reference}</th>
              <th className={th}>{copy.table.rate}</th>
              <th className={`${th} text-right`}>{copy.figures.accrued}</th>
              <th className={`${th} text-right`}>{copy.figures.vested}</th>
              <th className={`${th} text-right`}>{copy.figures.paid}</th>
              <th className={`${th} text-right`}>{copy.figures.payableNow}</th>
              <th className={th}>{copy.table.nextVesting}</th>
              <th className={th}>{copy.figures.status}</th>
              <th className={th}>{copy.table.actions}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ escrow, status }) => {
              const { id, datum: d } = escrow;
              const { decimals } = assetInfo(d.asset);
              const v = vested(d, now);
              const actions = actionsOf(escrow, status);
              return [
                <tr key={id} className="border-b border-border-strong/20">
                  <td className={`${td} figures whitespace-nowrap`} title={d.payee}>
                    {shortAddress(d.payee)}
                  </td>
                  <td className={`${td} max-w-44`} title={references[id]}>
                    {references[id] ?? "…"}
                  </td>
                  <td className={td}>{rateOf(d)}</td>
                  <td className={`${figure} font-semibold text-accrued`}>
                    <Amount quantity={earned(d, now)} decimals={decimals} />
                  </td>
                  <td className={`${figure} text-vested`}>
                    <Amount quantity={v} decimals={decimals} />
                  </td>
                  <td className={`${figure} text-paid`}>
                    <Amount quantity={d.paid} decimals={decimals} />
                  </td>
                  <td className={`${figure} text-payable`}>
                    <Amount quantity={v - d.paid} decimals={decimals} />
                  </td>
                  <td className={td}>{nextVesting(d, status, now)}</td>
                  <td className={`${td} font-semibold ${status === "paused" ? "text-warning" : ""}`}>{copy.status[status]}</td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-2">
                      {actions.map((a) => (
                        <Button key={a} variant={a === "cancel" ? "danger" : "quiet"} onClick={() => setOpen({ id, action: a })}>
                          {a === "addFunds" ? copy.outgoing.addFunds : copy.outgoing[a]}
                        </Button>
                      ))}
                    </div>
                    {d.kind.type === "clocked" && <p className="mt-1 text-micro text-text-3">{copy.outgoing.noAddFundsHourly}</p>}
                  </td>
                </tr>,
                open?.id === id && (
                  <tr key={`${id}-action`}>
                    <td colSpan={10} className="px-3 pb-4">
                      <div className="sticky left-3 max-w-[calc(100vw-4rem)]">
                      <ActionPanel
                        action={open.action}
                        escrow={escrow}
                        reference={references[id] ?? ""}
                        connected={connected}
                        onClose={() => setOpen(null)}
                        onDone={onChanged}
                      />
                      </div>
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
          <tfoot>
            {totals.map((t) => {
              const { ticker, decimals } = assetInfo(t.asset);
              return (
                <tr key={ticker} className="border-t border-border-strong/40 font-semibold">
                  <td className={td} colSpan={3}>
                    {copy.outgoing.totals(t.streams)} · {copy.outgoing.remainingInEscrow(formatAmount(t.remaining, decimals), ticker)}
                  </td>
                  <td className={`${figure} text-accrued`}>
                    <Amount quantity={t.accrued} decimals={decimals} />
                  </td>
                  <td className={td} />
                  <td className={`${figure} text-paid`}>
                    <Amount quantity={t.paid} decimals={decimals} />
                  </td>
                  <td className={`${figure} text-payable`}>
                    <Amount quantity={t.payableNow} decimals={decimals} />
                  </td>
                  <td className={td} colSpan={3} />
                </tr>
              );
            })}
          </tfoot>
        </table>
      </div>
    </section>
  );
}
