import type { BuiltTx } from "@meshsdk/core";
import { createStreams, reserveRequired, type StreamRow, streamDatum, unitOf } from "haba-off-chain";
import { useMemo, useState } from "react";

import { createConfig, streamAssets } from "../chain";
import { chainNow } from "../clock";
import { copy } from "../copy";
import { assetInfo, formatAmount, formatAsset, formatDate, shortAddress } from "../format";
import { heldBy } from "../outcome";
import { checkTerms, emptyTerms, lengthUnits, type LengthUnit, parseLength, type PayPeriod, type TermsInput } from "../terms";
import { useTransaction } from "../transaction";
import type { Connected } from "../wallet";
import { Choice, Field, inputClass } from "./Form";
import { PayrollRun } from "./PayrollRun";
import { Button, Panel } from "./States";
import { networkFeeLine, type OutcomeLine, OutcomeList, TxPanel } from "./TxPanel";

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
    { label: copy.outcome.deposit, value: `${ada(deposit)} ADA` },
    ...(built ? [networkFeeLine(built)] : []),
    {
      label: copy.outcome.totalDue(ada(deposit + networkFee + (isAda ? total + fee : feeOutput.lovelace)), ada(deposit)),
      value: formatAsset(total + fee, asset),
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
    <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <form className="flex flex-col gap-5" onSubmit={(e) => (e.preventDefault(), review())}>
        <p className="max-w-prose text-small text-text-2">{copy.create.intro}</p>
        <Field label={copy.fields.payee} help={copy.create.payeeHelp} problem={problemOf("payee")}>
          {(p) => <input {...p} className={inputClass} value={terms.payee} onChange={set("payee")} autoComplete="off" spellCheck={false} />}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={copy.fields.amount} problem={problemOf("amount")}>
            {(p) => <input {...p} className={inputClass} inputMode="decimal" value={terms.amount} onChange={set("amount")} />}
          </Field>
          <Field label={copy.fields.asset}>
            {(p) => (
              <select {...p} className={inputClass} value={assetIndex} onChange={(e) => setAssetIndex(Number(e.target.value))}>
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
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input {...p} className={inputClass} inputMode="numeric" value={lengthCount} onChange={(e) => setLengthCount(e.target.value)} />
              <select
                aria-label={copy.fields.length}
                className={inputClass}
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
        <p className="text-small text-text-2">{copy.create.defaults}</p>
        {problemOf("payPeriod") && (
          <p className="text-micro font-semibold text-danger">{`${copy.fields.payPeriod} ${problemOf("payPeriod")}.`}</p>
        )}
        <div>
          <Button variant="quiet" onClick={() => setMore((m) => !m)}>
            {more ? copy.create.fewerOptions : copy.create.moreOptions}
          </Button>
        </div>
        {more && (
          <div className="flex flex-col gap-5 border-l-2 border-border-strong pl-5">
            <Choice
              label={copy.fields.payPeriod}
              value={terms.payPeriod as PayPeriod}
              onChange={(payPeriod) => setTerms((t) => ({ ...t, payPeriod }))}
              options={[
                { value: "second", label: copy.create.everySecond },
                { value: "weekly", label: copy.create.weekly },
                { value: "epoch", label: copy.create.everyFiveDays },
                { value: "monthly", label: copy.create.monthly },
              ]}
            />
            {terms.payPeriod === "monthly" && <p className="text-micro text-text-2">{copy.create.monthlyNote}</p>}
            {terms.payPeriod === "epoch" && <p className="text-micro text-text-2">{copy.create.fiveDayNote}</p>}
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label={copy.fields.start} problem={problemOf("start")}>
                {(p) => <input {...p} type="datetime-local" className={inputClass} value={terms.start} onChange={set("start")} />}
              </Field>
              <Field label={copy.fields.end} problem={problemOf("end")}>
                {(p) => <input {...p} type="datetime-local" className={inputClass} value={terms.end} onChange={set("end")} />}
              </Field>
            </div>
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
            <Choice
              label={copy.create.streamType}
              value={hourly ? "hourly" : "scheduled"}
              onChange={(v) => setHourly(v === "hourly")}
              options={[
                { value: "scheduled", label: copy.create.scheduled },
                { value: "hourly", label: copy.create.hourly },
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
                {(p) => <input {...p} className={inputClass} inputMode="decimal" value={terms.hours} onChange={set("hours")} />}
              </Field>
            )}
          </div>
        )}
        <div>
          <Button onClick={review} disabled={busy || !createConfig}>
            {copy.create.reviewAndSign}
          </Button>
        </div>
        {!createConfig && <p className="text-small font-semibold text-danger">{copy.rejections.feeSettings}</p>}
      </form>
      <aside className="flex flex-col gap-4 rounded-inner bg-bg p-6">
        <h3 className="text-body font-extrabold">{copy.outcome.title}</h3>
        {"row" in checked && <OutcomeList lines={createLines([checked.row], asset, connected)} />}
        {"row" in checked && <p className="text-micro text-text-2">{copy.outcome.oneSignature(shortAddress(checked.row.payee))}</p>}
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

/** The create panel: one stream from the form, or a payroll run from a CSV file. */
export function CreateStream({ connected, onCreated, onClose }: { connected: Connected; onCreated(): void; onClose(): void }) {
  const [mode, setMode] = useState<"one" | "csv">("one");
  return (
    <Panel className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-title-m font-extrabold">{copy.create.title}</h2>
        <div className="flex flex-wrap items-center gap-3">
        <Choice
          label={copy.create.title}
          hideLabel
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
      </div>
      {mode === "one" ? <OneStream connected={connected} onCreated={onCreated} /> : <PayrollRun connected={connected} onCreated={onCreated} />}
    </Panel>
  );
}
