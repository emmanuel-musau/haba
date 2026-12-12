import { type ReactNode, useId } from "react";

export const inputClass =
  "h-[52px] w-full min-w-0 rounded-xl border-[1.5px] border-border-strong bg-transparent px-4 text-[17px] text-text placeholder:text-text-3";

/** An input for an amount or a count, in large tabular figures. */
export const figureInputClass = `${inputClass} figures text-[22px] font-semibold`;

export const selectClass = `${inputClass} appearance-none bg-[url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 14 14'%3E%3Cpath d='M3 5l4 4 4-4' fill='none' stroke='%23737b92' stroke-width='1.8' stroke-linecap='round'/%3E%3C/svg%3E")] bg-[right_16px_center] bg-no-repeat pr-11 font-semibold`;

/** A labelled control with its help text and, when it has one, the problem with its value. */
export function Field({
  label,
  help,
  problem,
  children,
}: {
  label: string;
  help?: ReactNode;
  problem?: string;
  children(props: { id: string; "aria-describedby": string; "aria-invalid": boolean }): ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[15px] font-semibold">
        {label}
      </label>
      {children({ id, "aria-describedby": `${id}-note`, "aria-invalid": !!problem })}
      <div id={`${id}-note`} className="text-[14px] leading-[1.4] empty:hidden">
        {problem ? <span className="font-semibold text-danger">{`${label} ${problem}.`}</span> : help && <span className="text-text-3">{help}</span>}
      </div>
    </div>
  );
}

const check = (
  <svg width="18" height="18" viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
    <circle cx="6" cy="6" r="6" className="fill-ink" />
    <path d="M3.2 6.2l1.8 1.8 3.6-3.8" fill="none" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const looks = {
  pills: {
    group: "flex flex-wrap gap-2",
    option: "rounded-pill border px-4 py-2 text-[14px]",
    on: "border-text bg-text font-semibold text-bg",
    off: "border-border-strong",
  },
  segmented: {
    group: "inline-flex gap-0.5 self-start rounded-pill border border-border-strong p-[3px]",
    option: "rounded-pill px-[18px] py-2 text-[14px]",
    on: "bg-text font-semibold text-bg",
    off: "hover:bg-bg",
  },
  cards: {
    group: "grid gap-2.5 sm:grid-flow-col sm:auto-cols-fr",
    option: "flex min-h-16 flex-col rounded-2xl text-[15px]",
    on: "border-[2.5px] border-ink bg-periwinkle px-3 py-2.5 text-ink",
    off: "border-[1.5px] border-border-strong px-3.5 py-3",
  },
};

/** A set of mutually exclusive choices, as pills, a segmented control or cards with a hint under each label. */
export function Choice<T extends string>({
  label,
  hideLabel = false,
  look = "pills",
  value,
  options,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  look?: keyof typeof looks;
  value: T;
  options: { value: NoInfer<T>; label: string; hint?: string }[];
  onChange(value: NoInfer<T>): void;
}) {
  const name = useId();
  const l = looks[look];
  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className={hideLabel ? "sr-only" : "mb-2 text-[15px] font-semibold"}>{label}</legend>
      <div className={l.group}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <label
              key={o.value}
              className={`cursor-pointer transition-colors duration-[120ms] ease-out-quart has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${l.option} ${on ? l.on : l.off}`}
            >
              <input type="radio" className="sr-only" name={name} value={o.value} checked={on} onChange={() => onChange(o.value)} />
              {look === "cards" ? (
                <>
                  <b className={`flex items-center justify-between gap-2 ${on ? "font-bold" : "font-semibold"}`}>
                    {o.label}
                    {on && check}
                  </b>
                  {o.hint && <span className={`text-[13px] ${on ? "text-[#2f3552]" : "text-text-3"}`}>{o.hint}</span>}
                </>
              ) : (
                o.label
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
