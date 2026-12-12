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

/** Preview, Signature, Submitted, Confirmed, with the current one marked. */
export function TxSteps({ state }: { state: TxState }) {
  const current = stepIndex[state.step];
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-1 text-micro font-semibold">
      {copy.outcome.steps.map((name, i) => (
        <li key={name} aria-current={i === current ? "step" : undefined} className={i <= current ? "text-text" : "text-text-3"}>
          {i + 1}. {name}
        </li>
      ))}
    </ol>
  );
}

export type OutcomeLine = { label: string; value: string };

/** The parties' amounts and fees a transaction moves, one per line. */
export function OutcomeList({ lines }: { lines: OutcomeLine[] }) {
  return (
    <dl className="flex flex-col divide-y divide-border-strong/40">
      {lines.map(({ label, value }) => (
        <div key={label} className="flex items-baseline justify-between gap-6 py-2.5">
          <dt className="text-small text-text-2">{label}</dt>
          <dd className="figures text-right text-small font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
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
              <Button onClick={onSign}>{copy.tx.sign}</Button>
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
