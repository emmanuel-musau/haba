import { afterEach, describe, expect, it } from "vitest";

import { loadEnv } from "./node.js";

const MNEMONIC = "test ".repeat(24).trim();

describe("loadEnv", () => {
  afterEach(() => {
    delete process.env.MNEMONIC;
    delete process.env.TREASURY_ADDRESS;
    delete process.env.CARDANO_NETWORK;
  });

  it("refuses a treasury address from another network", () => {
    process.env.MNEMONIC = MNEMONIC;
    process.env.CARDANO_NETWORK = "preprod";
    process.env.TREASURY_ADDRESS =
      "addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x";
    expect(loadEnv([])).toEqual({ ok: false, missing: ["TREASURY_ADDRESS (an addr_test1 address)"] });
  });
});
