import type { BuiltTx } from "@meshsdk/core";
import { createStreams, reserveRequired, type StreamRow, streamDatum, unitOf } from "haba-off-chain";
import { useMemo, useState } from "react";

import { createConfig, streamAssets } from "../chain";
import { chainNow } from "../clock";
import { copy } from "../copy";
import { assetInfo, formatAmount, formatAsset, formatDate, shortAddress } from "../format";
import { heldBy } from "../outcome";
import { checkTerms, emptyTerms, lengthUnits, type LengthUnit, parseLength, type PayPeriod, payPeriods, type TermsInput } from "../terms";
import { useTransaction } from "../transaction";
import type { Connected } from "../wallet";
import { Choice, Field, figureInputClass, inputClass, selectClass } from "./Form";
import { PayrollRun } from "./PayrollRun";
import { Button } from "./States";
import { networkFeeLine, type OutcomeLine, OutcomeList, TxPanel, TxSteps } from "./TxPanel";

type Asset = { policy: string; name: string };

const ada = (lovelace: bigint) => formatAmount(lovelace, 6, 2);

/** The protocol fee of streaming `total`, from the fee the deployment last read (D11); the built transaction has the exact one. */
const feeEstimate = (total: bigint) => (total * BigInt(createConfig?.settings.fee.current.feeBps ?? 0)) / 10_000n;

/** What creating `rows` moves (D25): estimated from the terms, or read from `built` once it exists. */
export function createLines(rows: StreamRow[], asset: Asset, connected: Connected, built?: BuiltTx): OutcomeLine[] {
  const { isAda } = unitOf(asset);
  const total = rows.reduce((sum, r) => sum + r.total, 0n);
  const deposit = built
    ? heldBy(built, "escrow", asset).lovelace - (isAda ? total : 0n)
    : rows.reduce((sum, r) => sum + reserveRequired(streamDatum(r, asset, connected.credential, connected.address)), 0n);
  const feeOutput = built ? heldBy(built, "fee", asset) : { asset: feeEstimate(total), lovelace: 0n };
  const fee = feeOutput.asset;
  const networkFee = built?.fee ?? 0n;
  const first = rows[0]!;
  const perPeriod =
    first.workMs !== undefined
      ? copy.tx.hourlyRate(formatAsset((first.total * 3_600_000n) / first.workMs, asset))
      : formatAsset((first.total * first.payPeriod) / (first.end - first.start), asset);
  return [
    {
      label: rows.length === 1 ? copy.outcome.streamedTo(shortAddress(first.payee), perPeriod) : copy.payrollRun.rows(rows.length),
      value: formatAsset(total, asset),
    },
    { label: copy.outcome.protocolFee, value: formatAsset(fee, asset) },
    ...(built ? [networkFeeLine(built)] : []),
    { label: copy.outcome.deposit, value: `${ada(deposit)} ADA`, tone: "deposit" },
    {
      label: copy.outcome.totalDue,
      value: formatAsset(total + fee, asset),
      tone: "total",
      detail: copy.outcome.totalAda(ada(deposit + networkFee + (isAda ? total + fee : feeOutput.lovelace)), ada(deposit)),
    },
  ];
}

/** Rejection 17 for creating `rows`: the asset and fee, and the deposit. */
export function shortOfFunds(rows: StreamRow[], asset: Asset, connected: Connected) {
  const total = rows.reduce((sum, r) => sum + r.total, 0n);
  const deposit = rows.reduce((sum, r) => sum + reserveRequired(streamDatum(r, asset, connected.credential, connected.address)), 0n);
  return copy.rejections.shortOfFunds(formatAsset(total + feeEstimate(total), asset), ada(deposit));
}

function OneStream({ connected, onCreated }: { connected: Connected; onCreated(): void }) {
  const [terms, setTerms] = useState<TermsInput>(emptyTerms);
  const [lengthCount, setLengthCount] = useState("12");
  const [lengthUnit, setLengthUnit] = useState<LengthUnit>("months");
  const [assetIndex, setAssetIndex] = useState(0);
  const [more, setMore] = useState(false);
  const [hourly, setHourly] = useState(false);
  const [tried, setTried] = useState(false);
  const tx = useTransaction(connected);

  const asset = streamAssets[assetIndex]!;
  const { ticker, decimals } = assetInfo(asset);
  const input: TermsInput = { ...terms, length: `${lengthCount} ${lengthUnit}`, hours: hourly ? terms.hours : "" };
  const checked = useMemo(() => checkTerms(input, decimals, chainNow()), [JSON.stringify(input), decimals]);
  const problemOf = (field: keyof typeof copy.fields) =>
    "problems" in checked && (tried || input[field as keyof TermsInput] !== emptyTerms[field as keyof TermsInput])
      ? checked.problems.find((p) => p.field === field)?.problem
      : undefined;
  const set = (field: keyof TermsInput) => (e: { target: { value: string } }) => setTerms((t) => ({ ...t, [field]: e.target.value }));

  const lengthMs = parseLength(input.length);
  const busy = tx.state.step !== "idle" && tx.state.step !== "failed";

  const review = () => {
    setTried(true);
    if (!("row" in checked) || !createConfig) return;
    const { row } = checkTerms(input, decimals, chainNow()) as { row: StreamRow };
    void tx
      .run((chain) => createStreams(chain, [row], { asset, ...createConfig! }), shortOfFunds([row], asset, connected))
      .then((ok) => ok && onCreated());
  };

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <form className="flex flex-col gap-[22px] rounded-3xl bg-surface p-5 sm:rounded-panel sm:p-8" onSubmit={(e) => (e.preventDefault(), review())}>
        <Field label={copy.fields.payee} help={copy.create.payeeHelp} problem={problemOf("payee")}>
          {(p) => <input {...p} className={inputClass} value={terms.payee} onChange={set("payee")} autoComplete="off" spellCheck={false} />}
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3 sm:grid-cols-[minmax(0,1fr)_170px]">
          <Field label={copy.fields.amount} problem={problemOf("amount")}>
            {(p) => <input {...p} className={figureInputClass} inputMode="decimal" value={terms.amount} onChange={set("amount")} />}
          </Field>
          <Field label={copy.fields.asset}>
            {(p) => (
              <select {...p} className={selectClass} value={assetIndex} onChange={(e) => setAssetIndex(Number(e.target.value))}>
                {streamAssets.map((a, i) => (
                  <option key={unitOf(a).unit} value={i}>
                    {assetInfo(a).ticker}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field
          label={copy.fields.length}
          help={lengthMs !== null && copy.create.lengthHelp(formatDate(chainNow() + lengthMs))}
          problem={problemOf("length")}
        >
          {(p) => (
            <div className="grid grid-cols-[120px_170px] gap-3">
              <input {...p} className={figureInputClass} inputMode="numeric" value={lengthCount} onChange={(e) => setLengthCount(e.target.value)} />
              <select
                aria-label={copy.fields.length}
                className={`${selectClass} font-normal`}
                value={lengthUnit}
                onChange={(e) => setLengthUnit(e.target.value as LengthUnit)}
              >
                {Object.keys(lengthUnits).map((u) => (
                  <option key={u} value={u}>
                    {copy.units[u as LengthUnit]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </Field>
        <p className="border-t border-line pt-[18px] text-[15px] leading-normal text-text-2">{copy.create.defaults}</p>
        {problemOf("payPeriod") && (
          <p className="text-[14px] font-semibold text-danger">{`${copy.fields.payPeriod} ${problemOf("payPeriod")}.`}</p>
        )}
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore((m) => !m)}
          className="inline-flex h-11 items-center gap-2 self-start rounded-pill border border-border-strong px-[18px] text-[15px]"
        >
          {more ? copy.create.fewerOptions : copy.create.moreOptions}
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className={more ? "rotate-180" : ""}>
            <path d="M3 5l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        {more && (
          <>
            <div className="flex flex-col gap-2.5">
              <Choice
                label={copy.fields.payPeriod}
                look="cards"
                value={terms.payPeriod as PayPeriod}
                onChange={(payPeriod) => setTerms((t) => ({ ...t, payPeriod }))}
                options={payPeriods.map((v) => ({ value: v, label: copy.create.periodCards[v][0], hint: copy.create.periodCards[v][1] }))}
              />
              <p className="text-[14px] leading-[1.45] text-text-2">
                {copy.create.monthlyNote} {copy.create.fiveDayNote}
              </p>
            </div>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label={copy.fields.start} problem={problemOf("start")}>
                {(p) => <input {...p} type="datetime-local" className={inputClass} value={terms.start} onChange={set("start")} />}
              </Field>
              <Field label={copy.fields.end} problem={problemOf("end")}>
                {(p) => <input {...p} type="datetime-local" className={inputClass} value={terms.end} onChange={set("end")} />}
              </Field>
              <Field label={copy.fields.guardian} problem={problemOf("guardian")}>
                {(p) => <input {...p} className={inputClass} value={terms.guardian} onChange={set("guardian")} autoComplete="off" spellCheck={false} />}
              </Field>
              <Field
                label={copy.fields.reference}
                help={copy.create.referenceBytes(new TextEncoder().encode(terms.reference.trim()).length)}
                problem={problemOf("reference")}
              >
                {(p) => <input {...p} className={inputClass} value={terms.reference} onChange={set("reference")} />}
              </Field>
            </div>
            <Choice
              label={copy.create.streamType}
              look="cards"
              value={hourly ? "hourly" : "scheduled"}
              onChange={(v) => setHourly(v === "hourly")}
              options={[
                { value: "scheduled", label: copy.create.scheduled, hint: copy.create.typeHints.scheduled },
                { value: "hourly", label: copy.create.hourly, hint: copy.create.typeHints.hourly },
              ]}
            />
            {hourly && (
              <Field
                label={copy.fields.hours}
                help={
                  "row" in checked && checked.row.workMs
                    ? copy.create.hourlyHelp(formatAmount((checked.row.total * 3_600_000n) / checked.row.workMs, decimals), ticker)
                    : undefined
                }
                problem={problemOf("hours")}
              >
                {(p) => <input {...p} className={figureInputClass} inputMode="decimal" value={terms.hours} onChange={set("hours")} />}
              </Field>
            )}
          </>
        )}
        <button type="submit" hidden />
      </form>
      <aside aria-label={copy.outcome.beforeYouSign} className="night flex flex-col gap-[18px] rounded-3xl p-5 sm:rounded-panel sm:px-[30px] sm:pt-[30px] sm:pb-7">
        <div className="flex flex-col gap-1.5">
          <span className="self-start rounded-pill border border-border-strong px-3.5 py-[5px] text-[14px] text-text-2">{copy.outcome.beforeYouSign}</span>
          <h2 className="mt-2 text-[28px] leading-none font-extrabold tracking-[-0.04em] sm:text-[36px]">{copy.outcome.title}</h2>
        </div>
        {"row" in checked && tx.state.step === "idle" && <OutcomeList lines={createLines([checked.row], asset, connected)} />}
        {"row" in checked && <p className="text-[14px] leading-[1.45] text-text-2">{copy.outcome.oneSignature(shortAddress(checked.row.payee))}</p>}
        {!createConfig && <p className="text-[14px] font-semibold text-danger">{copy.rejections.feeSettings}</p>}
        {tx.state.step === "idle" && (
          <>
            <Button variant="sign" onClick={review} disabled={busy || !createConfig}>
              {copy.create.reviewAndSign}
            </Button>
            <TxSteps state={tx.state} />
          </>
        )}
        <TxPanel
          state={tx.state}
          outcome={(built) => "row" in checked && <OutcomeList lines={createLines([checked.row], asset, connected, built)} />}
          confirmed={copy.states.transaction.created}
          onSign={tx.sign}
          onBack={tx.back}
          onClose={() => {
            if (tx.state.step === "confirmed") setTerms(emptyTerms), setTried(false);
            tx.reset();
          }}
        />
      </aside>
    </div>
  );
}

/** The create screen: one stream from the form, or a payroll run from a CSV file. */
export function CreateStream({ connected, onCreated, onClose }: { connected: Connected; onCreated(): void; onClose(): void }) {
  const [mode, setMode] = useState<"one" | "csv">("one");
  return (
    <>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Choice
              label={copy.create.title}
              hideLabel
              look="segmented"
              value={mode}
              onChange={setMode}
              options={[
                { value: "one", label: copy.payrollRun.oneStream },
                { value: "csv", label: copy.payrollRun.csv },
              ]}
            />
            <Button variant="quiet" onClick={onClose}>
              {copy.tx.close}
            </Button>
          </div>
          <h1 className="text-title-l font-extrabold">{mode === "one" ? copy.create.title : copy.payrollRun.title}</h1>
        </div>
        <p className="max-w-[420px] text-[16px] leading-normal text-text-2">{mode === "one" ? copy.create.intro : copy.payrollRun.intro}</p>
      </header>
      {mode === "one" ? <OneStream connected={connected} onCreated={onCreated} /> : <PayrollRun connected={connected} onCreated={onCreated} />}
    </>
  );
}
