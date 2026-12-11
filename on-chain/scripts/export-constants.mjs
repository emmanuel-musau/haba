// Writes the integer constants of lib/rillpay/constants.ak to ../blueprint/constants.json.
import { readFileSync, writeFileSync } from "node:fs";

const source = readFileSync("lib/rillpay/constants.ak", "utf8");
const constants = {};
for (const line of source.split("\n")) {
  if (!line.startsWith("pub const ")) continue;
  const match = /^pub const (\w+) = (-?[\d_]+)$/.exec(line.trim());
  if (!match) throw new Error(`Not an integer constant: ${line}`);
  constants[match[1]] = match[2].replaceAll("_", "");
}
writeFileSync("../blueprint/constants.json", JSON.stringify(constants, null, 2) + "\n");
console.log(`Exported ${Object.keys(constants).length} constants.`);
