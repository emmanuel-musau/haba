import { maxStreamsPerCreate, type StreamRow, unitOf } from "haba-off-chain";

import { streamAssets } from "./chain";
import { copy } from "./copy";
import { assetInfo } from "./format";
import { checkTerms, emptyTerms, type Problem, type TermsInput } from "./terms";

type Asset = { policy: string; name: string };

/** The columns of a payroll run file, in order. */
export const payrollColumns = ["payee", "asset", "amount", "length", "pay_period", "reference", "guardian"] as const;

const fieldOf = { pay_period: "payPeriod" } as const;

export const payrollTemplate = `${payrollColumns.join(",")}\naddr_test1...,tUSDCx,1000,12 months,monthly,Salary December,\n`;

export type PayrollRow = { line: number; row: StreamRow | null; problems: Problem[] };

export type Payroll =
  | { error: string }
  | { asset: Asset; rows: PayrollRow[]; valid: StreamRow[]; batches: StreamRow[][] };

/** The fields of each line of `text`, with double quotes around a field that holds a comma or a quote. */
export function parseCsv(text: string): string[][] {
  const lines: string[][] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") fields.push(field), (field = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      fields.push(field), lines.push(fields), (fields = []), (field = "");
    } else field += c;
  }
  if (field !== "" || fields.length > 0) fields.push(field), lines.push(fields);
  return lines.filter((l) => l.some((f) => f.trim() !== ""));
}

const assetByTicker = (ticker: string) =>
  streamAssets.find((a) => assetInfo(a).ticker.toLowerCase() === ticker.trim().toLowerCase()) ?? null;

/** A payroll run file read at `now`: each row checked, one asset for the run (D14), and the valid rows in batches of one create transaction. */
export function readPayroll(text: string, now: bigint): Payroll {
  const [header, ...lines] = parseCsv(text);
  if (!header || header.map((h) => h.trim().toLowerCase()).join(",") !== payrollColumns.join(",")) {
    return { error: copy.checks.header(payrollColumns.join(", ")) };
  }
  if (lines.length === 0) return { error: copy.checks.noRows };

  const assets = lines.map((l) => assetByTicker(l[1] ?? ""));
  const units = new Set(assets.filter((a) => a !== null).map((a) => unitOf(a).unit));
  if (units.size > 1) return { error: copy.rejections.mixedAssets };
  const asset = assets.find((a) => a !== null) ?? streamAssets[0]!;
  const { decimals } = assetInfo(asset);

  const rows = lines.map((fields, i): PayrollRow => {
    const input: TermsInput = { ...emptyTerms, payPeriod: "", length: "" };
    payrollColumns.forEach((column, c) => {
      if (column !== "asset") input[column === "pay_period" ? fieldOf[column] : column] = fields[c] ?? "";
    });
    const checked = checkTerms(input, decimals, now);
    const problems = "problems" in checked ? checked.problems : [];
    if (assets[i] === null) problems.unshift({ field: "asset", problem: copy.checks.notAsset });
    return { line: i + 1, row: problems.length === 0 && "row" in checked ? checked.row : null, problems };
  });

  const valid = rows.flatMap((r) => (r.row ? [r.row] : []));
  const batches = Array.from({ length: Math.ceil(valid.length / maxStreamsPerCreate) }, (_, b) =>
    valid.slice(b * maxStreamsPerCreate, (b + 1) * maxStreamsPerCreate),
  );
  return { asset, rows, valid, batches };
}
