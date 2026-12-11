import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { readDeployment, readHistory } from "./deploy.js";

describe("readDeployment", () => {
  it("upgrades a format 1 record and records the upgrade", () => {
    const file = join(mkdtempSync(join(tmpdir(), "rillpay-deploy-")), "devnet.json");
    const versions = [{ version: 1, scriptHash: "ab", rewardAddress: "stake_test1", registered: true }];
    writeFileSync(file, JSON.stringify({ format: 1, network: "devnet", streams: versions, current: 1 }));

    const upgraded = { format: 2, network: "devnet", paymentStreams: versions, current: 1 };
    expect(readDeployment("devnet", file)).toEqual(upgraded);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(upgraded);
    expect(readHistory(file).map(({ event, from, to }) => ({ event, from, to }))).toEqual([
      { event: "format-upgraded", from: 1, to: 2 },
    ]);
  });
});
