import { describe, expect, it } from "vitest";

import { devnetReady, freshAddress, fundedChain, holds } from "./devnet.fixture.js";
import { mintTusdcx, TUSDCX_DECIMALS } from "./tusdcx.js";

describe.runIf(devnetReady)("tUSDCx on a Yaci devnet", () => {
  it("mints 10,000 tUSDCx to another address and reads it back", async () => {
    const chain = await fundedChain("100");
    const to = await freshAddress();
    const amount = 10_000n * 10n ** BigInt(TUSDCX_DECIMALS);
    const { unit } = await mintTusdcx(chain, to, amount);
    expect(await holds(chain.provider, to, unit)).toBe(amount);
  }, 120_000);
});
