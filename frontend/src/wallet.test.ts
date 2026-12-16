import { describe, expect, it } from "vitest";

import { canRestore } from "./wallet";

const installed = [{ id: "eternl" }];
const trusting = { eternl: { isEnabled: async () => true } };

describe("canRestore", () => {
  it("restores only a remembered, installed wallet that still trusts the site", async () => {
    expect(await canRestore("eternl", installed, trusting)).toBe(true);
    expect(await canRestore(null, installed, trusting)).toBe(false);
    expect(await canRestore("lace", installed, { lace: { isEnabled: async () => true } })).toBe(false);
    expect(await canRestore("eternl", installed, { eternl: { isEnabled: async () => false } })).toBe(false);
    expect(await canRestore("eternl", installed, { eternl: { isEnabled: () => Promise.reject(new Error("refused")) } })).toBe(false);
    const throwing = { eternl: { isEnabled: (): Promise<boolean> => { throw new Error("locked"); } } };
    expect(await canRestore("eternl", installed, throwing)).toBe(false);
    const silent = { eternl: { isEnabled: () => new Promise<boolean>(() => {}) } };
    expect(await canRestore("eternl", installed, silent, 10)).toBe(false);
  });
});
