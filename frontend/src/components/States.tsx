import { type ReactNode, useEffect, useState } from "react";

import { copy } from "../copy";

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-panel bg-surface p-8 ${className}`}>{children}</section>;
}

export function Button({
  children,
  onClick,
  variant = "primary",
  disabled = false,
}: {
  children: ReactNode;
  onClick(): void;
  variant?: "primary" | "quiet" | "danger";
  disabled?: boolean;
}) {
  const look =
    variant === "primary"
      ? "bg-text text-bg hover:opacity-90"
      : variant === "danger"
        ? "border border-danger text-danger hover:bg-bg"
        : "border border-border-strong text-text hover:bg-bg";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`min-h-11 rounded-pill px-5 text-small font-semibold transition-opacity duration-[120ms] ease-out-quart disabled:cursor-not-allowed disabled:opacity-50 ${look}`}
    >
      {children}
    </button>
  );
}

/** A titled message with an optional action, for the empty, gate and failure states. */
export function Message({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <Panel className="flex flex-col items-start gap-4">
      <h2 className="text-title-m font-extrabold">{title}</h2>
      {body && <p className="max-w-prose text-text-2">{body}</p>}
      {action}
    </Panel>
  );
}

export function LoadFailed({ onRetry }: { onRetry(): void }) {
  return (
    <Message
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
    <div aria-hidden className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-inner bg-surface" />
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
