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

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-11 cursor-pointer items-center rounded-pill bg-text px-5 text-small font-semibold text-bg has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus">
          {run ? copy.payrollRun.replaceFile : copy.payrollRun.chooseFile}
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void load(e.target.files?.[0])} />
        </label>
        <a className="text-small font-semibold underline" href={templateHref} download="payroll-run.csv">
          {copy.payrollRun.downloadTemplate}
        </a>
      </div>

      {run && "error" in run && <p className="text-small font-semibold text-danger">{run.error}</p>}

      {ready && (
        <>
          <p className="text-small font-semibold">
            {copy.payrollRun.rows(ready.rows.length)} · {copy.payrollRun.ready(ready.valid.length)} ·{" "}
            <span className={fixing.length > 0 ? "text-danger" : ""}>{copy.payrollRun.needFixing(fixing.length)}</span>
          </p>
          {fixing.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-small text-text-2">{copy.payrollRun.fixRows(fixing.length, ready.valid.length)}</p>
              <ul className="flex flex-col gap-1 text-small text-danger">
                {fixing.flatMap((r) =>
                  r.problems.map((p) => (
                    <li key={`${r.line}-${p.field}`}>{copy.rejections.csvRow(r.line, copy.fields[p.field], p.problem)}</li>
                  )),
                )}
              </ul>
            </div>
          )}
          {ready.batches.length > 0 && (
            <>
              <OutcomeList lines={createLines(ready.valid, ready.asset, connected)} />
              <p className="text-small text-text-2">{copy.payrollRun.signCount(ready.batches.length)}</p>
              <ol className="flex flex-col gap-1 text-small">
                {ready.batches.map((b, i) => {
                  const from = first;
                  first += b.length;
                  return (
                    <li key={i} className="flex justify-between gap-4">
                      <span>{copy.payrollRun.transaction(i + 1, from, from + b.length - 1)}</span>
                      <span className="font-semibold">{statusOf(i)}</span>
                    </li>
                  );
                })}
              </ol>
              <p className="text-small font-semibold">{copy.payrollRun.confirmedOf(done, ready.batches.length)}</p>
              {done < ready.batches.length && (tx.state.step === "idle" || tx.state.step === "failed") && (
                <div>
                  <Button onClick={start} disabled={!createConfig}>
                    {copy.payrollRun.createValid(ready.valid.length - ready.batches.slice(0, done).flat().length)}
                  </Button>
                </div>
              )}
              <TxPanel
                state={tx.state}
                outcome={(built) => <OutcomeList lines={createLines(ready.batches[current] ?? [], ready.asset, connected, built)} />}
                confirmed={copy.payrollRun.confirmedOf(done, ready.batches.length)}
                onSign={tx.sign}
                onBack={tx.back}
                onClose={tx.reset}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
