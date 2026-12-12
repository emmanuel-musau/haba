import { deserializeAddress, pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { maxStreamsPerCreate } from "haba-off-chain";
import { describe, expect, it } from "vitest";

import { copy } from "./copy";
import { readPayroll } from "./payroll";
import { MONTH_MS } from "./terms";

const payee = "addr_test1qrwdfl6h8eyaewj0e0a2dnrmh2drmzmnxjq5j6fxqmqldnwekfs3uynqzznw2l530wja4uxhya938kk00uryrueqfq7seg0vph";
const { pubKeyHash, stakeCredentialHash } = deserializeAddress(payee);
const mainnetPayee = serializeAddressObj(pubKeyAddress(pubKeyHash, stakeCredentialHash), 1);
const header = "payee,asset,amount,length,pay_period,reference,guardian";
const now = 1_765_000_000_000n;

describe("readPayroll", () => {
  it("reads valid rows as streams and batches them per create transaction", () => {
    const rows = Array.from({ length: maxStreamsPerCreate + 1 }, (_, i) => `${payee},tUSDCx,1000.5,12 months,monthly,"Salary, row ${i}",`);
    const run = readPayroll([header, ...rows].join("\n"), now);
    if ("error" in run) throw new Error(run.error);
    expect(run.valid).toHaveLength(maxStreamsPerCreate + 1);
    expect(run.batches.map((b) => b.length)).toEqual([maxStreamsPerCreate, 1]);
    expect(run.valid[0]).toEqual({
      payee,
      total: 1_000_500_000n,
      start: now,
      end: now + 12n * MONTH_MS,
      payPeriod: MONTH_MS,
      guardian: undefined,
      label: "Salary, row 0",
    });
  });

  it("names the field and problem of each row that needs fixing", () => {
    const run = readPayroll(
      [
        header,
        `${mainnetPayee},tUSDCx,0,12 months,monthly,,`,
        `not-an-address,tUSDCx,1.0000001,a year,daily,${"x".repeat(65)},`,
        `${payee},tUSDCx,10,1 weeks,monthly,,`,
        `${payee},tUSDCx,10,2 weeks,weekly,,`,
      ].join("\n"),
      now,
    );
    if ("error" in run) throw new Error(run.error);
    expect(run.rows.map((r) => r.problems)).toEqual([
      [
        { field: "payee", problem: copy.checks.otherNetwork },
        { field: "amount", problem: copy.checks.notAmount(6) },
      ],
      [
        { field: "payee", problem: copy.checks.notAddress },
        { field: "amount", problem: copy.checks.notAmount(6) },
        { field: "length", problem: copy.checks.notLength },
        { field: "payPeriod", problem: copy.checks.notPayPeriod },
        { field: "reference", problem: copy.checks.referenceBytes(65) },
      ],
      [{ field: "payPeriod", problem: copy.checks.periodOverLength }],
      [],
    ]);
    expect(run.valid).toHaveLength(1);
  });

  it("refuses a run that mixes assets or has the wrong header", () => {
    expect(readPayroll(`${header}\n${payee},tUSDCx,1,1 months,monthly,,\n${payee},ADA,1,1 months,monthly,,`, now)).toEqual({
      error: copy.rejections.mixedAssets,
    });
    expect(readPayroll(`payee,amount\n${payee},1`, now)).toEqual({ error: copy.checks.header(header.split(",").join(", ")) });
  });
});
