import type { BuiltTx } from "@meshsdk/core";
import type { Chain } from "haba-off-chain";
import { useCallback, useRef, useState } from "react";

import { network, provider } from "./chain";
import { copy } from "./copy";
import { formatDateTime } from "./format";
import type { Connected } from "./wallet";

export type TxState =
  | { step: "idle" }
  | { step: "building" }
  | { step: "review"; built: BuiltTx }
  | { step: "signing"; built: BuiltTx }
  | { step: "submitted"; txHash: string }
  | { step: "confirmed"; txHash: string }
  | { step: "failed"; message: string };

class Withdrawn extends Error {}

const at = (iso: string) => formatDateTime(BigInt(Date.parse(iso)));

/** The builder and validator refusals of app-design.md's rejections table, by the message the off-chain builders throw. */
const refusals: [RegExp, (m: RegExpExecArray) => string][] = [
  [/already paused/, () => copy.rejections.alreadyPaused],
  [/is not paused/, () => copy.rejections.notPaused],
  [/can (?:resume|clock in|clock out) from (\S+)/, (m) => copy.rejections.tooEarly(at(m[1]!))],
  [/Clock in is open from (\S+) to (\S+)/, (m) => copy.rejections.clockInWindow(at(m[1]!), at(m[2]!))],
  [/resumes when its payee clocks in/, () => copy.rejections.resumeHourly],
  [/cannot be topped up/, () => copy.rejections.addFundsHourly],
  [/only adds funds and moves the end later/, () => copy.rejections.addFundsShrinks],
  [/lower what the payee has earned/, () => copy.rejections.lowersAccrued],
  [/fee settings are not on chain/, () => copy.rejections.feeSettings],
  [/needs a refundTo address/, () => copy.rejections.refundAddress],
];

/** What the app says about an error from building, signing or submitting; `shortOfFunds` when the wallet cannot pay. */
export function messageOf(error: unknown, shortOfFunds?: string): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === "SIGN_DECLINED") return copy.rejections.declined;
  if (code === "INSUFFICIENT_FUNDS" && shortOfFunds) return shortOfFunds;
  if (code === "INSUFFICIENT_COLLATERAL") return copy.rejections.noCollateral;
  const text = error instanceof Error ? error.message : String(error);
  for (const [pattern, say] of refusals) {
    const match = pattern.exec(text);
    if (match) return say(match);
  }
  return copy.rejections.submissionFailed(text);
}

/** Runs transactions with a connected wallet, stopping each one built at review until `sign` or `back`. */
export function useTransaction(connected: Connected | null) {
  const [state, setState] = useState<TxState>({ step: "idle" });
  const pending = useRef<{ sign(): void; back(): void } | null>(null);

  const run = useCallback(
    async (job: (chain: Chain) => Promise<unknown>, shortOfFunds?: string): Promise<boolean> => {
      if (!connected) return false;
      setState({ step: "building" });
      const chain: Chain = {
        provider,
        network,
        wallet: connected.wallet,
        review: (built) =>
          new Promise<void>((resolve, reject) => {
            pending.current = {
              sign: () => (setState({ step: "signing", built }), resolve()),
              back: () => reject(new Withdrawn()),
            };
            setState({ step: "review", built });
          }),
        submitted: (txHash) => setState({ step: "submitted", txHash }),
      };
      try {
        await job(chain);
        setState((s) => (s.step === "submitted" ? { step: "confirmed", txHash: s.txHash } : s));
        return true;
      } catch (error) {
        setState(error instanceof Withdrawn ? { step: "idle" } : { step: "failed", message: messageOf(error, shortOfFunds) });
        return false;
      } finally {
        pending.current = null;
      }
    },
    [connected],
  );

  const sign = useCallback(() => pending.current?.sign(), []);
  const back = useCallback(() => pending.current?.back(), []);
  const reset = useCallback(() => setState({ step: "idle" }), []);

  return { state, run, sign, back, reset };
}
