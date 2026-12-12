import { describe, expect, it } from "vitest";

import { payDue } from "./agent.js";
import { createStreams, type StreamRow } from "./create.js";
import { deployedPayer, devnetReady, freshAddress, fundedChain } from "./devnet.fixture.js";
import { PayoutError } from "./payout.js";
import { stream } from "./reads.js";

// The devnet's 300 s safe zone cannot place a 600 s upper bound.
const validForMs = 240_000;

describe.runIf(devnetReady)("payout agent on a Yaci devnet", () => {
  it("pays every due payment stream once when two agents race, then finds nothing left", async () => {
    const { chain, settings, version, tusdcx } = await deployedPayer();
    const rival = await fundedChain("1000");
    const now = BigInt(Date.now());
    const day = 86_400_000n;
    const rows: StreamRow[] = [
      { payee: await freshAddress(), total: 3_000_000_000n, start: now - 6n * day, end: now + 24n * day, payPeriod: 1000n },
      { payee: await freshAddress(), total: 3_000_000_000n, start: now - 6n * day, end: now + 24n * day, payPeriod: 1000n },
      { payee: await freshAddress(), total: 400_000_000n, start: now - 29n * day, end: now - day, workMs: 40n * 3_600_000n },
    ];
    const { ids } = await createStreams(chain, rows, { asset: tusdcx.asset, settings, version });
    const options = { versions: [version], validForMs, spreadMs: 0n };

    const runs = await Promise.allSettled([payDue(chain, options), payDue(rival, options)]);
    const paid = runs.flatMap((r) => (r.status === "fulfilled" ? r.value.ids : []));
    expect(paid.sort()).toEqual([...ids].sort());
    for (const r of runs) {
      if (r.status === "rejected") expect([r.reason instanceof PayoutError, r.reason.txHashes]).toEqual([true, []]);
    }

    const reads = { versions: [version] };
    for (const id of ids.slice(0, 2)) {
      const { datum } = (await stream(chain.provider, id, reads))!;
      expect([datum.paidPeriods, datum.paid > 0n]).toEqual([1n, true]);
    }
    expect(await stream(chain.provider, ids[2]!, reads)).toBeNull();
    expect(await payDue(chain, options)).toEqual({ txHashes: [], ids: [] });
  }, 600_000);
});
