import { type ReactNode, useEffect, useState } from "react";

import { copy } from "../copy";

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-3xl bg-surface p-5 sm:rounded-panel sm:p-8 ${className}`}>{children}</section>;
}

const buttonLooks = {
  primary: "h-11 bg-text px-[18px] text-[14px] font-semibold text-bg hover:opacity-90 sm:h-12 sm:px-[22px] sm:text-[15px]",
  quiet: "h-11 border border-border-strong px-5 text-[14px] text-text hover:bg-bg sm:h-12 sm:text-[15px]",
  danger: "h-11 border border-danger px-5 text-[14px] font-semibold text-danger hover:bg-bg sm:h-12 sm:text-[15px]",
  sign: "h-14 w-full bg-periwinkle text-[17px] font-bold text-ink hover:opacity-90",
  dangerSign: "h-[52px] bg-danger px-[22px] text-[16px] font-bold text-ink hover:opacity-90",
};

export function Button({
  children,
  onClick,
  variant = "primary",
  disabled = false,
}: {
  children: ReactNode;
  onClick(): void;
  variant?: keyof typeof buttonLooks;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`rounded-pill transition-opacity duration-[120ms] ease-out-quart disabled:cursor-not-allowed disabled:opacity-50 ${buttonLooks[variant]}`}
    >
      {children}
    </button>
  );
}

/** A titled message with an optional action, for the empty, gate and failure states; `tone` edges it for a warning or an error. */
export function Message({ title, body, action, tone }: { title: string; body?: string; action?: ReactNode; tone?: "warning" | "danger" }) {
  const edge = tone === "warning" ? "border-2 border-warning" : tone === "danger" ? "border-2 border-danger" : "";
  return (
    <section className={`flex max-w-[460px] flex-col items-start gap-[11px] rounded-3xl bg-surface px-6 pt-[22px] pb-6 ${edge}`}>
      <h2 className="text-[25px] leading-[1.02] font-extrabold tracking-[-0.035em]">{title}</h2>
      {body && <p className="text-[15px] leading-[1.45] text-text-2">{body}</p>}
      {action && <div className="mt-1 flex flex-wrap gap-2.5">{action}</div>}
    </section>
  );
}

export function LoadFailed({ onRetry }: { onRetry(): void }) {
  return (
    <Message
      tone="danger"
      title={copy.states.loadFailed.title}
      body={copy.states.loadFailed.body}
      action={<Button onClick={onRetry}>{copy.everywhere.tryAgain}</Button>}
    />
  );
}

/** Shown above figures kept from the last read when a later one fails. */
export function RefreshFailed({ onRetry }: { onRetry(): void }) {
  return (
    <div role="status" className="flex items-center justify-between gap-4 rounded-inner border border-warning px-4 py-3 text-small">
      <span className="font-semibold text-warning">{copy.everywhere.couldntRefresh}</span>
      <Button variant="quiet" onClick={onRetry}>
        {copy.everywhere.retry}
      </Button>
    </div>
  );
}

/** Skeleton rows the size of the content, shown after 200 ms and for at least 400 ms. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 200);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <div aria-hidden className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex animate-pulse flex-col gap-[11px] rounded-3xl bg-surface px-6 pt-[22px] pb-6">
          <div className="h-[30px] w-24 rounded-pill bg-line" />
          <div className="mt-1 h-[58px] w-full max-w-[300px] rounded-[10px] bg-line" />
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            <div className="h-[74px] rounded-2xl bg-line" />
            <div className="h-[74px] rounded-2xl bg-line" />
            <div className="h-[74px] rounded-2xl bg-line" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Keeps `loading` true for at least 400 ms once it has been true for 200 ms, so a skeleton never flashes. */
export function useSkeleton(loading: boolean): boolean {
  const [since, setSince] = useState<number | null>(null);
  const [, rerender] = useState(0);
  useEffect(() => {
    if (loading && since === null) setSince(Date.now());
    if (!loading && since !== null) {
      const left = since + 200 + 400 - Date.now();
      if (left <= 0) return setSince(null);
      const timer = setTimeout(() => (setSince(null), rerender((n) => n + 1)), left);
      return () => clearTimeout(timer);
    }
  }, [loading, since]);
  return loading || (since !== null && Date.now() - since >= 200);
}
