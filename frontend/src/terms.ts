import { deserializeAddress } from "@meshsdk/core";
import { type Credential, epochSchedule, networkIdOf, type PaymentStreamDatum, type StreamRow } from "haba-off-chain";

import { network, networkId } from "./chain";
import { copy } from "./copy";
import { formatAsset, parseAmount } from "./format";

export const DAY_MS = 86_400_000n;
const WEEK_MS = 7n * DAY_MS;
/** A twelfth of a 365-day year, about 30.4 days (D6). */
export const MONTH_MS = (365n * DAY_MS) / 12n;
const HOUR_MS = 3_600_000n;

export const payPeriods = ["second", "weekly", "epoch", "monthly"] as const;
export type PayPeriod = (typeof payPeriods)[number];

export const lengthUnits = { days: DAY_MS, weeks: WEEK_MS, months: MONTH_MS } as const;
export type LengthUnit = keyof typeof lengthUnits;

/** A stream's terms as typed in the create form or a CSV row. Empty optional fields take the defaults of D27. */
export type TermsInput = {
  payee: string;
  amount: string;
  /** A number and a unit, such as "12 months". */
  length: string;
  payPeriod: string;
  reference: string;
  guardian: string;
  /** A date and time; now when empty. */
  start: string;
  /** A date and time; `length` after the start when empty. */
  end: string;
  /** Contracted hours, which make the stream hourly; scheduled when empty. */
  hours: string;
};

export const emptyTerms: TermsInput = {
  payee: "",
  amount: "",
  length: "12 months",
  payPeriod: "monthly",
  reference: "",
  guardian: "",
  start: "",
  end: "",
  hours: "",
};

export type Problem = { field: keyof typeof copy.fields; problem: string };

/** The payment credential of an address. */
export function credentialOf(address: string): Credential {
  const { pubKeyHash, scriptHash } = deserializeAddress(address);
  return pubKeyHash ? { type: "key", hash: pubKeyHash } : { type: "script", hash: scriptHash };
}

/** Why `text` is not a wallet address on the app's network, or null when it is one. */
export function addressProblem(text: string): string | null {
  if (!/^addr(_test)?1[0-9a-z]+$/.test(text)) return copy.checks.notAddress;
  try {
    if (!credentialOf(text).hash) return copy.checks.notAddress;
  } catch {
    return copy.checks.notAddress;
  }
  return networkIdOf(text) === networkId ? null : copy.checks.otherNetwork;
}

const payPeriodNames: Record<string, PayPeriod> = {
  second: "second",
  "every second": "second",
  weekly: "weekly",
  epoch: "epoch",
  "every 5 days": "epoch",
  monthly: "monthly",
};

/** A length such as "12 months" or "30 days" in milliseconds, or null. */
export function parseLength(text: string): bigint | null {
  const match = /^(\d+)\s*(day|week|month)s?$/i.exec(text.trim());
  if (!match || BigInt(match[1]!) === 0n) return null;
  return BigInt(match[1]!) * lengthUnits[`${match[2]!.toLowerCase()}s` as LengthUnit];
}

const parseTime = (text: string): bigint | null => {
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : BigInt(ms);
};

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** The schedule a pay period preset gives from `start` over `lengthMs` (D6); every 5 days starts at the next epoch boundary after `now`. */
export function schedule(payPeriod: PayPeriod, start: bigint, lengthMs: bigint, now: bigint) {
  if (payPeriod === "epoch") {
    const epochMs = epochSchedule(network, now, 1n).payPeriod;
    const epochs = (lengthMs + epochMs / 2n) / epochMs;
    return epochSchedule(network, now, epochs > 0n ? epochs : 1n);
  }
  const period = payPeriod === "second" ? 1000n : payPeriod === "weekly" ? WEEK_MS : MONTH_MS;
  return { start, end: start + lengthMs, payPeriod: period };
}

/** `input` as a row for `createStreams` at `now`, or every problem it has; `decimals` are the asset's. */
export function checkTerms(input: TermsInput, decimals: number, now: bigint): { row: StreamRow } | { problems: Problem[] } {
  const problems: Problem[] = [];
  const problem = (field: Problem["field"], text: string) => problems.push({ field, problem: text });

  const payee = input.payee.trim();
  const payeeProblem = payee === "" ? copy.checks.missing : addressProblem(payee);
  if (payeeProblem) problem("payee", payeeProblem);

  const total = input.amount.trim() === "" ? null : parseAmount(input.amount, decimals);
  if (total === null) problem("amount", input.amount.trim() === "" ? copy.checks.missing : copy.checks.notAmount(decimals));

  const lengthMs = parseLength(input.length);
  if (lengthMs === null) problem("length", copy.checks.notLength);

  const payPeriod = payPeriodNames[input.payPeriod.trim().toLowerCase()];
  if (!payPeriod) problem("payPeriod", copy.checks.notPayPeriod);

  const reference = input.reference.trim();
  if (bytes(reference) > 64) problem("reference", copy.checks.referenceBytes(bytes(reference)));

  const guardianText = input.guardian.trim();
  const guardianProblem = guardianText === "" ? null : addressProblem(guardianText);
  if (guardianProblem) problem("guardian", guardianProblem);

  const startAt = input.start.trim() === "" ? now : parseTime(input.start);
  if (startAt === null) problem("start", copy.checks.notDate);
  const endAt = input.end.trim() === "" ? null : parseTime(input.end);
  if (input.end.trim() !== "" && endAt === null) problem("end", copy.checks.notDate);

  const hoursText = input.hours.trim();
  const hours = hoursText === "" ? null : /^\d+(\.\d+)?$/.test(hoursText) && Number(hoursText) > 0 ? Number(hoursText) : NaN;
  if (Number.isNaN(hours)) problem("hours", copy.checks.notHours);

  if (problems.length > 0 || total === null || lengthMs === null || !payPeriod || startAt === null) return { problems };

  const span = endAt !== null ? endAt - startAt : lengthMs;
  if (span <= 0n) return { problems: [{ field: "end", problem: copy.checks.endBeforeStart }] };
  const guardian = guardianText === "" ? undefined : credentialOf(guardianText);
  const label = reference === "" ? undefined : reference;

  if (hours !== null) {
    const workMs = BigInt(Math.round(hours * Number(HOUR_MS)));
    if (workMs > span) return { problems: [{ field: "hours", problem: copy.checks.hoursOverLength }] };
    return { row: { payee, total, start: startAt, end: startAt + span, workMs, guardian, label } };
  }

  const terms = schedule(payPeriod, startAt, span, now);
  if (terms.payPeriod > terms.end - terms.start) return { problems: [{ field: "payPeriod", problem: copy.checks.periodOverLength }] };
  return { row: { payee, total, ...terms, guardian, label } };
}

const count = (n: bigint, unit: string) => (n === 1n ? unit : `${n} ${unit}s`);

const duration = (ms: bigint) =>
  ms % DAY_MS === 0n ? count(ms / DAY_MS, "day") : ms % HOUR_MS === 0n ? count(ms / HOUR_MS, "hour") : count(ms / 1000n, "second");

type NamedPeriod = Exclude<keyof typeof copy.tx.perPeriod, "hour">;

/** The named pay period `payPeriod` is, or null for any other length. */
function namedPeriod(payPeriod: bigint): NamedPeriod | null {
  const named: [bigint, NamedPeriod][] = [
    [1000n, "second"],
    [WEEK_MS, "week"],
    [epochSchedule(network, 0n, 1n).payPeriod, "epoch"],
    [MONTH_MS, "month"],
  ];
  return named.find(([ms]) => ms === payPeriod)?.[1] ?? null;
}

const periodLabels: Record<NamedPeriod, string> = {
  second: copy.create.everySecond,
  week: copy.create.weekly,
  epoch: copy.create.everyFiveDays,
  month: copy.create.monthly,
};

/** A stream's pay period as the create form names it, such as "Weekly". */
export function payPeriodOf(d: PaymentStreamDatum): string {
  const named = namedPeriod(d.payPeriod);
  return named ? periodLabels[named] : copy.tx.every(duration(d.payPeriod));
}

/** How much a stream vests and how often, such as "1,000.00 tUSDCx a month"; an hourly stream's hourly rate. */
export function rateOf(d: PaymentStreamDatum): string {
  if (d.kind.type === "clocked") return copy.tx.hourlyRate(formatAsset((d.asset.total * HOUR_MS) / d.kind.workMs, d.asset));
  const per = (d.asset.total * d.payPeriod) / (d.end - d.start);
  const named = namedPeriod(d.payPeriod);
  const period = named ? copy.tx.perPeriod[named] : copy.tx.every(duration(d.payPeriod));
  return `${formatAsset(per, d.asset, d.payPeriod === 1000n ? 6 : 2)} ${period}`;
}
