// Checks the compiled earned functions against test-vectors/earned.json.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "rillpay-vectors-"));
const { cases } = JSON.parse(readFileSync("test-vectors/earned.json", "utf8"));

const compiled = (name) => {
  const file = join(dir, `${name}.hex`);
  const exported = execFileSync("aiken", ["export", "-m", "rillpay/earned", "-n", name], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  writeFileSync(file, JSON.parse(exported).compiledCode);
  return file;
};

const credential = `Constr 0 [B #${"00".repeat(28)}]`;
const address = `Constr 0 [${credential}, Constr 1 []]`;
const datum = (c) =>
  `Constr 0 [${credential}, ${address}, ${address}, Constr 1 [], ` +
  `Constr 0 [B #, B #, I ${c.total}], I ${c.start}, I ${c.end}, I ${c.step}, ` +
  `${c.paused_at === null ? "Constr 1 []" : `Constr 0 [I ${c.paused_at}]`}, I ${c.paused_for}, I ${c.paid_periods}, I 0]`;

const evaluate = (file, c, withTime) => {
  const args = [`(con data (${datum(c)}))`, ...(withTime ? [`(con data (I ${c.t}))`] : [])];
  const out = execFileSync("aiken", ["uplc", "eval", "-c", file, ...args]);
  const match = /\(con (?:integer|bool) (-?\d+|True|False)\)/.exec(JSON.parse(out).result);
  if (!match) throw new Error(`${c.name}: unexpected result ${out}`);
  return match[1] === "True" ? true : match[1] === "False" ? false : Number(match[1]);
};

const functions = {
  earned: [compiled("earned"), true],
  withdrawable: [compiled("withdrawable"), true],
  payout_period: [compiled("payout_period"), true],
  payout_due: [compiled("payout_due"), true],
  reserve_required: [compiled("reserve_required"), false],
};
let failures = 0;
for (const c of cases) {
  for (const [name, [file, withTime]] of Object.entries(functions)) {
    const actual = evaluate(file, c, withTime);
    if (actual !== c[name]) {
      failures++;
      console.error(`✗ ${c.name}: ${name} = ${actual}, expected ${c[name]}`);
    }
  }
}
console.log(`${cases.length} earned vectors, ${failures} failed.`);
process.exit(failures === 0 ? 0 : 1);
