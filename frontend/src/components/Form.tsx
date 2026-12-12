import { type ReactNode, useId } from "react";

export const inputClass =
  "min-h-11 w-full rounded-control border border-border-strong bg-surface px-3 text-body text-text placeholder:text-text-3";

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
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-small font-semibold">
        {label}
      </label>
      {children({ id, "aria-describedby": `${id}-note`, "aria-invalid": !!problem })}
      <div id={`${id}-note`} className="text-micro">
        {problem ? <span className="font-semibold text-danger">{`${label} ${problem}.`}</span> : <span className="text-text-2">{help}</span>}
      </div>
    </div>
  );
}

/** A row of mutually exclusive choices. */
export function Choice<T extends string>({
  label,
  hideLabel = false,
  value,
  options,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  value: T;
  options: { value: NoInfer<T>; label: string }[];
  onChange(value: NoInfer<T>): void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className={hideLabel ? "sr-only" : "mb-1.5 text-small font-semibold"}>{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={`flex min-h-11 cursor-pointer items-center rounded-pill border px-4 text-small font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${
              o.value === value ? "border-text bg-text text-bg" : "border-border-strong"
            }`}
          >
            <input type="radio" className="sr-only" name={name} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
