import { describe, expect, it } from "vitest";

import { batches } from "./payout.js";

describe("batches", () => {
  it("keeps each version's escrows apart and caps every batch", () => {
    const escrows = ["a1", "b1", "a2", "a3", "b2", "a4", "a5"];
    expect(batches(escrows, (e) => e[0]!, 2)).toEqual([["a1", "a2"], ["a3", "a4"], ["a5"], ["b1", "b2"]]);
  });
});
