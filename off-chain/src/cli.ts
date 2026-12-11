import { bundledBlueprint } from "./blueprint.js";
import { loadEnv } from "./node.js";

// Runnable entry point for `just dev` / `npm start`: shows the bundled
// blueprint and whether the environment is ready to submit transactions. The
// blueprint is bundled from ../blueprint/plutus.json before this runs (the npm
// "pre" hooks call scripts/bundle-blueprint.mjs).

if (bundledBlueprint === null) {
  console.log("No blueprint bundled.");
  console.log("Build the on-chain component first:  just -f ../on-chain/Justfile build");
} else {
  console.log("Bundled on-chain blueprint:");
  for (const v of bundledBlueprint.validators) console.log(`  ${v.title}`);
  console.log("");
  const env = loadEnv();
  if (env.ok) {
    console.log("Environment ready. Deploy with: just deploy <devnet|preprod>");
  } else {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
  }
}
