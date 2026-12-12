import { createStreams } from "haba-off-chain";
import { useState } from "react";

import { createConfig } from "../chain";
import { chainNow } from "../clock";
import { copy } from "../copy";
import { type Payroll, payrollTemplate, readPayroll } from "../payroll";
import { useTransaction } from "../transaction";
import type { Connected } from "../wallet";
import { createLines, shortOfFunds } from "./CreateStream";
import { Button } from "./States";
import { OutcomeList, TxPanel } from "./TxPanel";

const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(payrollTemplate)}`;

/** A payroll run from a CSV file: each row checked, then one create transaction per batch, each reviewed before signing. */
export function PayrollRun({ connected, onCreated }: { connected: Connected; onCreated(): void }) {
  const [run, setRun] = useState<Payroll | null>(null);
  const [current, setCurrent] = useState(-1);
  const [done, setDone] = useState(0);
  const tx = useTransaction(connected);

  const load = async (file: File | undefined) => {
    if (!file) return;
    setRun(readPayroll(await file.text(), chainNow()));
    setCurrent(-1);
    setDone(0);
    tx.reset();
  };

  const start = () => {
    if (!run || "error" in run || !createConfig) return;
    const { asset, batches } = run;
    void tx.run(async (chain) => {
      for (let i = done; i < batches.length; i++) {
        setCurrent(i);
        await createStreams(chain, batches[i]!, { asset, ...createConfig! });
        setDone(i + 1);
        onCreated();
      }
    }, shortOfFunds(batches.slice(done).flat(), asset, connected));
  };

  const statusOf = (i: number) =>
    i < done
      ? copy.payrollRun.confirmed
      : i !== current
        ? copy.payrollRun.queued
        : tx.state.step === "submitted"
          ? copy.payrollRun.submitted
          : tx.state.step === "review" || tx.state.step === "signing"
            ? copy.payrollRun.waitingForSignature
            : copy.payrollRun.queued;

  const ready = run && !("error" in run) ? run : null;
  const fixing = ready?.rows.filter((r) => r.problems.length > 0) ?? [];
  let first = 1;

  const fileButton = "inline-flex h-11 cursor-pointer items-center rounded-pill border border-border-strong px-4 text-[14px]";
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <section className="flex flex-col gap-[18px] rounded-3xl bg-surface p-5 sm:rounded-panel sm:px-[30px] sm:py-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {ready ? (
            <span className="text-[14px] text-text-3">
              {copy.payrollRun.rows(ready.rows.length)} · {copy.payrollRun.ready(ready.valid.length)} · {copy.payrollRun.needFixing(fixing.length)}
            </span>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <a className={fileButton} href={templateHref} download="payroll-run.csv">
              {copy.payrollRun.downloadTemplate}
            </a>
            <label className={`${fileButton} has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${run ? "" : "border-text bg-text font-semibold text-bg"}`}>
              {run ? copy.payrollRun.replaceFile : copy.payrollRun.chooseFile}
              <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void load(e.target.files?.[0])} />
            </label>
          </div>
        </div>
        {run && "error" in run && (
          <p role="alert" className="rounded-2xl border-2 border-danger px-4 py-3.5 text-[15px] leading-[1.45] font-semibold text-danger">
            {run.error}
          </p>
        )}
        {fixing.length > 0 && ready && (
          <div role="alert" className="flex flex-col gap-2 rounded-2xl border-2 border-danger px-4 py-3.5 text-[15px] leading-[1.45]">
            <p>
              <b className="font-semibold text-danger">{copy.payrollRun.needFixing(fixing.length)}.</b> {copy.payrollRun.fixRows(fixing.length, ready.valid.length)}
            </p>
            <ul className="flex flex-col gap-1 text-[14px] text-danger">
              {fixing.flatMap((r) =>
                r.problems.map((p) => <li key={`${r.line}-${p.field}`}>{copy.rejections.csvRow(r.line, copy.fields[p.field], p.problem)}</li>),
              )}
            </ul>
          </div>
        )}
      </section>

      {ready && ready.batches.length > 0 && (
        <div className="flex flex-col gap-4">
          <aside aria-label={copy.outcome.beforeYouSign} className="night flex flex-col gap-4 rounded-3xl p-5 sm:rounded-panel sm:p-7">
            <span className="self-start rounded-pill border border-border-strong px-3.5 py-[5px] text-[14px] text-text-2">
              {copy.payrollRun.beforeYouSign(ready.valid.length)}
            </span>
            {tx.state.step === "idle" && <OutcomeList lines={createLines(ready.valid, ready.asset, connected)} />}
            <p className="text-[14px] leading-[1.45] text-text-2">{copy.payrollRun.signCount(ready.batches.length)}</p>
            {done < ready.batches.length && (tx.state.step === "idle" || tx.state.step === "failed") && (
              <Button variant="sign" onClick={start} disabled={!createConfig}>
                {copy.payrollRun.createValid(ready.valid.length - ready.batches.slice(0, done).flat().length)}
              </Button>
            )}
            <TxPanel
              state={tx.state}
              outcome={(built) => <OutcomeList lines={createLines(ready.batches[current] ?? [], ready.asset, connected, built)} />}
              confirmed={copy.payrollRun.confirmedOf(done, ready.batches.length)}
              onSign={tx.sign}
              onBack={tx.back}
              onClose={tx.reset}
            />
          </aside>
          <section aria-label={copy.payrollRun.whileCreating} className="flex flex-col gap-3.5 rounded-3xl bg-surface p-5 sm:rounded-panel sm:px-7 sm:py-[26px]">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-[26px] font-extrabold tracking-[-0.03em]">{copy.payrollRun.whileCreating}</h2>
              <span className="text-[14px] text-text-3">{copy.payrollRun.confirmedOf(done, ready.batches.length)}</span>
            </div>
            <div aria-hidden className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${ready.batches.length}, minmax(0, 1fr))` }}>
              {ready.batches.map((_, i) => (
                <i
                  key={i}
                  className={`h-2 rounded-[4px] ${i < done ? "bg-accrued" : i === current && tx.state.step !== "idle" ? "border-[1.5px] border-focus bg-periwinkle" : "bg-line"}`}
                />
              ))}
            </div>
            <ol className="flex flex-col text-[15px] leading-[1.4]">
              {ready.batches.map((b, i) => {
                const from = first;
                first += b.length;
                return (
                  <li key={i} className="flex justify-between gap-3 border-t border-line py-3">
                    <b className="font-semibold">{copy.payrollRun.transaction(i + 1, from, from + b.length - 1)}</b>
                    <b className={`text-right font-semibold ${i < done ? "text-accrued" : i === current ? "text-vested" : "text-text-3"}`}>{statusOf(i)}</b>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      )}
    </div>
  );
}
