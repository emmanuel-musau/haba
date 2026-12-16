import type { BuiltTx } from "@meshsdk/core";
import {
  cancel,
  type Chain,
  earned,
  type Escrow,
  lovelaceOf,
  pause,
  resume,
  topUp,
  unitOf,
} from "haba-off-chain";
import { type ReactNode, useState } from "react";

import { versions } from "../chain";
import { useChainNow } from "../clock";
import { copy } from "../copy";
import { assetInfo, formatAmount, formatAsset, parseAmount, shortAddress } from "../format";
import { boundsOf, heldBy } from "../outcome";
import { nextVestingText, splitOf, type Status, statusOf, vestsAsAccrued } from "../status";
import { useReferences } from "../streams";
import { DAY_MS, rateOf } from "../terms";
import { totalsByAsset } from "../totals";
import { useTransaction } from "../transaction";
import type { Connected } from "../wallet";
import { Amount } from "./Amount";
import { Choice, Field, figureInputClass } from "./Form";
import { StreamLink } from "./Shell";
import { StatusPill } from "./Balance";
import { Button } from "./States";
import { networkFeeLine, OutcomeList, TxPanel } from "./TxPanel";

type Action = "pause" | "resume" | "addFunds" | "cancel";
type Role = "payer" | "guardian";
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

/** The actions `role` has on a stream in its state; a guardian cannot add funds. */
function actionsOf({ datum: d }: Escrow, status: Status, role: Role): Action[] {
  const clocked = d.kind.type === "clocked";
  return [
    ...(status === "paused" && !clocked ? (["resume"] as const) : []),
    ...((clocked ? status === "clockedIn" : d.pausedAt === null && status !== "ended") ? (["pause"] as const) : []),
    ...(!clocked && role === "payer" ? (["addFunds"] as const) : []),
    "cancel" as const,
  ];
}

/** The end that keeps a stream's rate when `add` is added: the length grows in proportion, rounded down so accrual never slows. */
const endAfterAdding = ({ start, end, asset }: Escrow["datum"], add: bigint) => start + ((end - start) * (asset.total + add)) / asset.total;

/** What an action does, at `upper` (or `lower` for resume) of the built transaction, or at `now` before it is built (D25). */
function actionOutcome(role: Role, action: Action, escrow: Escrow, reference: string, add: bigint, now: bigint, built?: BuiltTx): ReactNode {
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
    const payer = role === "payer" ? null : shortAddress(d.refundTo);
    text = copy.outcome.cancel(payee, formatAsset(owed, d.asset), payer, formatAsset(rest, d.asset), formatAmount(refund - (isAda ? rest : 0n), 6));
  }
  return (
    <div className="flex flex-col gap-3.5">
      <h2 className="text-[24px] leading-none font-extrabold tracking-[-0.04em] sm:text-[34px]">{text}</h2>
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
  role,
  action,
  escrow,
  reference,
  connected,
  onClose,
  onDone,
}: {
  role: Role;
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
    <div className="night flex flex-col gap-3.5 rounded-panel p-7">
      <span className="self-start rounded-pill border border-border-strong px-3.5 py-[5px] text-[14px] text-text-2">
        {[label, reference].filter(Boolean).join(" · ")}
      </span>
      {action === "addFunds" && (
        <Field label={copy.table.addAmount} problem={amount !== "" && add === null ? copy.checks.notAmount(decimals) : undefined}>
          {(p) => <input {...p} className={`${figureInputClass} max-w-xs`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
        </Field>
      )}
      {tx.state.step === "idle" && add !== null && actionOutcome(role, action, escrow, reference, add, now)}
      {(tx.state.step === "idle" || tx.state.step === "failed") && (
        <div className="grid grid-cols-[1fr_auto] gap-2.5">
          <Button
            variant={action === "cancel" ? "dangerSign" : "sign"}
            disabled={add === null}
            onClick={() => void tx.run((chain) => jobs[action](chain, escrow, add ?? 0n)).then((ok) => ok && onDone())}
          >
            {copy.create.reviewAndSign}
          </Button>
          <Button variant="quiet" onClick={onClose}>
            {action === "cancel" ? copy.outgoing.keepStream : copy.tx.back}
          </Button>
        </div>
      )}
      <TxPanel
        state={tx.state}
        outcome={(built) => actionOutcome(role, action, escrow, reference, add ?? 0n, now, built)}
        onSign={tx.sign}
        onBack={tx.back}
        onClose={() => (tx.state.step === "confirmed" ? onClose() : tx.reset())}
      />
    </div>
  );
}

const th = "pr-2.5 pb-2.5 text-left text-[13px] font-medium whitespace-nowrap text-text-3";
const td = "h-12 border-t border-line py-2.5 pr-2.5 align-middle text-[15px]";
const figure = `${td} figures whitespace-nowrap text-right`;

/** A payer's outgoing payments (status filters, header `actions`, totals) or a guardian's streams you oversee: each stream's terms, live figures and actions. */
export function StreamTable({
  role,
  streams,
  connected,
  onChanged,
  actions: headerActions,
}: {
  role: Role;
  streams: Escrow[];
  connected: Connected;
  onChanged(): void;
  actions?: ReactNode;
}) {
  const payer = role === "payer";
  const title = payer ? copy.outgoing.title : copy.oversee.title;
  const now = useChainNow();
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<{ id: string; action: Action } | null>(null);
  const references = useReferences(streams.map((s) => s.id));
  const withStatus = streams.map((e) => ({ escrow: e, status: statusOf(e.datum, now) }));
  const count = (f: Filter) => withStatus.filter(({ status }) => f === "all" || filterOf[status] === f).length;
  const shown = withStatus.filter(({ status }) => filter === "all" || filterOf[status] === filter);
  const totals = totalsByAsset(
    shown.map(({ escrow }) => escrow.datum),
    now,
  );

  return (
    <>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <div className="flex flex-col gap-3.5">
          <h1 className="text-title-l font-extrabold">{title}</h1>
          {payer && (
            <Choice
              label={copy.figures.status}
              hideLabel
              value={filter}
              onChange={setFilter}
              options={(Object.keys(copy.outgoing.filters) as Filter[]).map((f) => ({ value: f, label: `${copy.outgoing.filters[f]} ${count(f)}` }))}
            />
          )}
        </div>
        {payer ? <div className="flex gap-2.5">{headerActions}</div> : <p className="max-w-[470px] text-body text-text-2">{copy.oversee.intro}</p>}
      </header>
      <section aria-label={title} className="overflow-x-auto rounded-3xl bg-surface px-6 pt-[22px] pb-2 sm:rounded-panel">
        <table className="w-full min-w-[1272px] table-fixed border-collapse">
          <caption className="sr-only">{title}</caption>
          <colgroup>
            {[140, 120, 110, 150, 140, 136, 130, 120, 226].map((w, i) => (
              <col key={i} style={{ width: w }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className={`${th} pl-2`}>{copy.fields.payee}</th>
              <th className={th}>{copy.fields.reference}</th>
              <th className={`${th} text-right`}>{copy.table.rate}</th>
              <th className={`${th} text-right text-accrued`}>{copy.figures.accrued}</th>
              <th className={`${th} text-right text-vested`}>{copy.figures.vested}</th>
              <th className={`${th} text-right text-paid`}>{copy.figures.paid}</th>
              <th className={th}>{copy.table.nextVesting}</th>
              <th className={th}>{copy.figures.status}</th>
              <th className={th}>{copy.table.actions}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ escrow, status }) => {
              const { id, datum: d } = escrow;
              const { decimals } = assetInfo(d.asset);
              const split = splitOf(d, now);
              const actions = actionsOf(escrow, status, role);
              return [
                <tr key={id}>
                  <td className={`${td} figures truncate pl-2 font-semibold`} title={d.payee}>
                    {shortAddress(d.payee)}
                    {!payer && (
                      <span className="block truncate text-[12px] font-normal text-text-3" title={d.refundTo}>
                        {copy.oversee.paidBy(shortAddress(d.refundTo))}
                      </span>
                    )}
                  </td>
                  <td className={`${td} truncate text-text-2`} title={references[id]}>
                    {references[id] ?? "…"}
                  </td>
                  <td className={`${td} text-right leading-tight`}>{rateOf(d)}</td>
                  <td className={`${figure} text-[17px] font-semibold`}>
                    {vestsAsAccrued(d) ? "·" : <Amount quantity={split.accrued} decimals={decimals} fractionClass="text-[0.72em] opacity-60" />}
                  </td>
                  <td className={`${figure} font-semibold`}>
                    <Amount quantity={split.vested} decimals={decimals} />
                  </td>
                  <td className={figure}>
                    <Amount quantity={split.paid} decimals={decimals} />
                  </td>
                  <td className={`${td} pl-3 leading-tight`}>{nextVestingText(d, status, now)}</td>
                  <td className={td}>
                    <StatusPill status={status} />
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {actions.map((a) => (
                        <button
                          key={a}
                          type="button"
                          onClick={() => setOpen({ id, action: a })}
                          className={`h-11 rounded-pill border px-[13px] text-[14px] ${a === "cancel" ? "border-danger font-semibold text-danger" : "border-border-strong"}`}
                        >
                          {a === "addFunds" ? copy.outgoing.addFunds : copy.outgoing[a]}
                        </button>
                      ))}
                      <StreamLink id={id} className="px-1 text-[14px] text-focus underline">
                        {copy.outgoing.viewStream}
                      </StreamLink>
                    </div>
                  </td>
                </tr>,
                open?.id === id && (
                  <tr key={`${id}-action`}>
                    <td colSpan={9} className="pb-4">
                      <div className="sticky left-0 max-w-[min(640px,calc(100vw-4rem))]">
                        <ActionPanel
                          role={role}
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
            {payer && totals.map((t) => {
              const { ticker, decimals } = assetInfo(t.asset);
              const foot = "border-t-2 border-text py-2.5 pr-2.5 text-[15px] font-semibold";
              return (
                <tr key={ticker}>
                  <td className={`${foot} pl-2 text-[14px] font-medium text-text-2`} colSpan={3}>
                    {copy.outgoing.totals(t.streams)}
                  </td>
                  <td className={`${foot} figures text-right text-accrued`}>
                    <Amount quantity={t.accrued} decimals={decimals} />
                  </td>
                  <td className={`${foot} figures text-right text-vested`}>
                    <Amount quantity={t.vested} decimals={decimals} />
                  </td>
                  <td className={`${foot} figures text-right text-paid`}>
                    <Amount quantity={t.paid} decimals={decimals} />
                  </td>
                  <td className={`${foot} pl-3 text-[14px] font-medium text-text-2`} colSpan={3}>
                    {copy.outgoing.remainingInEscrow(formatAmount(t.remaining, decimals), ticker)}
                  </td>
                </tr>
              );
            })}
          </tfoot>
        </table>
        <p className="px-2 py-3 text-[13px] text-text-3">
          {copy.everywhere.amountsIn(totals.map((t) => assetInfo(t.asset).ticker).join(", "))} {payer && copy.outgoing.noAddFundsHourly}
        </p>
      </section>
    </>
  );
}
