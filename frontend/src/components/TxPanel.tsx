import type { BuiltTx } from "@meshsdk/core";
import type { ReactNode } from "react";

import { explorerTx } from "../chain";
import { copy } from "../copy";
import { formatAmount } from "../format";
import type { TxState } from "../transaction";
import { Button } from "./States";

const stepIndex: Record<TxState["step"], number> = {
  idle: 0,
  building: 0,
  review: 0,
  failed: 0,
  signing: 1,
  submitted: 2,
  confirmed: 3,
};

/** Preview, Signature, Submitted, Confirmed, with the steps reached so far marked. */
export function TxSteps({ state }: { state: TxState }) {
  const current = stepIndex[state.step];
  return (
    <ol aria-label={copy.tx.steps} className="grid grid-cols-4 gap-2 text-[13px] text-text-2">
      {copy.outcome.steps.map((name, i) => (
        <li key={name} aria-current={i === current ? "step" : undefined} className={`flex flex-col gap-1.5 ${i <= current ? "text-text" : ""}`}>
          <i className={`h-1 rounded-sm ${i <= current ? "bg-vested" : "bg-line"}`} />
          {i + 1} {name}
        </li>
      ))}
    </ol>
  );
}

export type OutcomeLine = { label: string; value: string; tone?: "deposit" | "total"; detail?: string };

/** The parties' amounts and fees a transaction moves, one per line, with the total due set large. */
export function OutcomeList({ lines }: { lines: OutcomeLine[] }) {
  const total = lines.find((l) => l.tone === "total");
  return (
    <>
      <dl className="grid grid-cols-[1fr_auto] gap-x-[18px] text-[15px] leading-[1.35] sm:text-[16px]">
        {lines
          .filter((l) => l !== total)
          .map(({ label, value, tone }) => [
            <dt key={label} className={`border-t border-line py-[13px] ${tone === "deposit" ? "text-accrued" : ""}`}>
              {label}
            </dt>,
            <dd key={`${label}-v`} className={`figures border-t border-line py-[13px] text-right font-semibold ${tone === "deposit" ? "text-accrued" : ""}`}>
              {value}
            </dd>,
          ])}
      </dl>
      {total && (
        <div className="flex flex-col gap-1.5 border-t border-border-strong pt-4">
          <span className="text-[14px] text-text-2">{total.label}</span>
          <p className="figures text-[36px] leading-[0.95] font-extrabold tracking-[-0.045em] sm:text-[46px]">{total.value}</p>
          {total.detail && <p className="text-[16px] font-semibold">{total.detail}</p>}
        </div>
      )}
    </>
  );
}

export const networkFeeLine = (built: BuiltTx): OutcomeLine => ({
  label: copy.outcome.networkFee,
  value: `${formatAmount(built.fee, 6, 6)} ADA`,
});

/** A transaction from review to confirmation: `outcome` says what the built transaction does before the wallet asks for a signature (D25). */
export function TxPanel({
  state,
  outcome,
  confirmed,
  onSign,
  onBack,
  onClose,
}: {
  state: TxState;
  outcome(built: BuiltTx): ReactNode;
  confirmed?: string;
  onSign(): void;
  onBack(): void;
  onClose(): void;
}) {
  if (state.step === "idle") return null;
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-4 rounded-inner border border-border-strong p-5">
      <TxSteps state={state} />
      {state.step === "building" && <p className="text-small text-text-2">{copy.tx.building}</p>}
      {(state.step === "review" || state.step === "signing") && (
        <>
          <h3 className="text-body font-extrabold">
            {state.step === "review" ? copy.states.transaction.review : copy.states.transaction.waiting}
          </h3>
          {outcome(state.built)}
          {state.step === "review" && (
            <div className="flex flex-wrap gap-3">
              <Button variant="sign" onClick={onSign}>
                {copy.tx.sign}
              </Button>
              <Button variant="quiet" onClick={onBack}>
                {copy.tx.back}
              </Button>
            </div>
          )}
        </>
      )}
      {(state.step === "submitted" || state.step === "confirmed") && (
        <>
          <h3 className="text-body font-extrabold">
            {state.step === "submitted" ? copy.states.transaction.submitted : (confirmed ?? copy.states.transaction.confirmed)}
          </h3>
          <a className="text-small font-semibold underline" href={explorerTx(state.txHash)} target="_blank" rel="noreferrer">
            {copy.everywhere.viewOnExplorer}
          </a>
          {state.step === "confirmed" && (
            <div>
              <Button variant="quiet" onClick={onClose}>
                {copy.tx.done}
              </Button>
            </div>
          )}
        </>
      )}
      {state.step === "failed" && (
        <>
          <p className="text-small font-semibold text-danger">{state.message}</p>
          <div>
            <Button variant="quiet" onClick={onClose}>
              {copy.everywhere.tryAgain}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
