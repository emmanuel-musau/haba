// Checks the compiled earned functions and payment stream IDs against test-vectors/.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "haba-vectors-"));
const { cases } = JSON.parse(readFileSync("test-vectors/earned.json", "utf8"));

const compiled = (name) => {
  const file = join(dir, `${name}.hex`);
  const exported = execFileSync("aiken", ["export", "-m", "haba/earned", "-n", name], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  writeFileSync(file, JSON.parse(exported).compiledCode);
  return file;
};

const credential = `Constr 0 [B #${"00".repeat(28)}]`;
const address = `Constr 0 [${credential}, Constr 1 []]`;
const option = (t) => (t === null ? "Constr 1 []" : `Constr 0 [I ${t}]`);
const kind = (k) => (k ? `Constr 1 [I ${k.work_ms}, ${option(k.clocked_in_at)}]` : "Constr 0 []");
const datum = (c) =>
  `Constr 0 [${credential}, ${address}, ${address}, Constr 1 [], ` +
  `Constr 0 [B #, B #, I ${c.total}], I ${c.start}, I ${c.end}, I ${c.pay_period}, ` +
  `${option(c.paused_at)}, I ${c.paused_for}, I ${c.paid_periods}, I 0, ${kind(c.kind)}]`;

const run = (file, args) => JSON.parse(execFileSync("aiken", ["uplc", "eval", "-c", file, ...args])).result;

const evaluate = (file, c, withTime) => {
  const args = [`(con data (${datum(c)}))`, ...(withTime ? [`(con data (I ${c.t}))`] : [])];
  const out = run(file, args);
  const match = /\(con (?:integer|bool) (-?\d+|True|False)\)/.exec(out);
  if (!match) throw new Error(`${c.name}: unexpected result ${out}`);
  return match[1] === "True" ? true : match[1] === "False" ? false : Number(match[1]);
};

const functions = {
  earned: [compiled("earned"), true],
  vested: [compiled("vested"), true],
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

const ids = JSON.parse(readFileSync("test-vectors/payment-stream-id.json", "utf8")).cases;
const idFile = compiled("payment_stream_id");
for (const c of ids) {
  const seed = `Constr 0 [B #${c.seed.tx_hash}, I ${c.seed.output_index}]`;
  const actual = /#([0-9a-f]*)/.exec(run(idFile, [`(con data (${seed}))`, `(con data (I ${c.i}))`]))?.[1];
  if (actual !== c.id) {
    failures++;
    console.error(`✗ payment_stream_id(${c.seed.tx_hash}#${c.seed.output_index}, ${c.i}) = ${actual}, expected ${c.id}`);
  }
}
console.log(`${cases.length} earned and ${ids.length} payment stream ID vectors, ${failures} failed.`);
process.exit(failures === 0 ? 0 : 1);
