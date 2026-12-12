import { KoiosProvider, pubKeyAddress, YaciProvider, scriptAddress, serializeAddressObj } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { paymentStreamId } from "./create.js";
import { encodePaymentStreamDatum, mintRedeemerToData, type PaymentStreamDatum, spendRedeemerToData } from "./datum.js";
import { history, label, streamsByPayee } from "./reads.js";

const hash = (byte: string) => byte.repeat(28);
const tx = (byte: string) => byte.repeat(32);
const scriptHash = hash("aa");
const payer = serializeAddressObj(pubKeyAddress(hash("11"), hash("22")), 0);
const [payee, other] = [hash("33"), hash("44")].map((h) => serializeAddressObj(pubKeyAddress(h), 0)) as [string, string];
const escrowAt = serializeAddressObj(scriptAddress(scriptHash, hash("22")), 0);
const seed = { txHash: tx("01"), outputIndex: 0 };
const ids = [paymentStreamId(seed, 0), paymentStreamId(seed, 1)] as [string, string];
const usd = { policy: hash("bb"), name: "55534443" };

const datum = (payeeAddress: string, paid: bigint): PaymentStreamDatum => ({
  payer: { type: "key", hash: hash("11") },
  refundTo: payer,
  payee: payeeAddress,
  guardian: null,
  asset: { ...usd, total: 1_000n },
  start: 0n,
  end: 1_000_000n,
  payPeriod: 1000n,
  pausedAt: null,
  pausedFor: 0n,
  paidPeriods: 0n,
  paid,
  kind: { type: "continuous" },
});

const out = (txHash: string, i: number, address: string, assets: [string, string, number][], inline?: string) => ({
  tx_hash: txHash,
  tx_index: i,
  address,
  payment_addr: { bech32: address },
  value: "5000000",
  asset_list: assets.map(([policy_id, asset_name, quantity]) => ({ policy_id, asset_name, quantity: String(quantity) })),
  inline_datum: inline ? { bytes: inline } : null,
});
const escrowOut = (txHash: string, i: number, id: string, d: PaymentStreamDatum) =>
  out(txHash, i, escrowAt, [[scriptHash, id, 1], [usd.policy, usd.name, Number(d.asset.total - d.paid)]], encodePaymentStreamDatum(d));
const spending = (input: { tx_hash: string; tx_index: number }, redeemer: object) => ({
  script_hash: scriptHash,
  spends_input: { tx_hash: input.tx_hash, tx_index: input.tx_index },
  input: { redeemer: { purpose: "spend", datum: { value: redeemer } } },
});

const created = [escrowOut(tx("02"), 0, ids[0], datum(other, 0n)), escrowOut(tx("02"), 1, ids[1], datum(payee, 0n))];
const paid = escrowOut(tx("03"), 0, ids[1], datum(payee, 300n));
const txInfo: Record<string, object> = {
  [tx("02")]: {
    tx_hash: tx("02"),
    inputs: [out(seed.txHash, 0, payer, [])],
    outputs: created,
    metadata: { "674": { msg: ["", "Rent"] } },
    plutus_contracts: [{ script_hash: scriptHash, spends_input: null, input: { redeemer: { purpose: "mint", datum: { value: mintRedeemerToData({ type: "Create", seed }) } } } }],
  },
  [tx("03")]: {
    tx_hash: tx("03"),
    inputs: [created[1], out(tx("08"), 0, other, [])],
    outputs: [paid, out(tx("03"), 1, payee, [[usd.policy, usd.name, 300]], "5820" + ids[1])],
    plutus_contracts: [spending(created[1], spendRedeemerToData("Payout"))],
  },
  [tx("04")]: {
    tx_hash: tx("04"),
    inputs: [out(tx("09"), 0, payer, []), paid],
    outputs: [out(tx("04"), 0, payee, [[usd.policy, usd.name, 200]], "5820" + ids[1]), out(tx("04"), 1, payer, [[usd.policy, usd.name, 500]], "5820" + ids[1])],
    plutus_contracts: [spending(paid, spendRedeemerToData("Cancel"))],
  },
};

const blockTimes: Record<string, number> = { [tx("02")]: 100, [tx("03")]: 200, [tx("04")]: 300 };

const koios = Object.assign(Object.create(KoiosProvider.prototype) as KoiosProvider, {
  get: async (url: string) => {
    if (!url.startsWith("asset_txs")) throw new Error(`Unexpected Koios call ${url}`);
    const hashes = url.includes(ids[1]) ? [tx("04"), tx("03"), tx("02")] : [tx("02")];
    return hashes.map((h) => ({ tx_hash: h, block_time: blockTimes[h] }));
  },
  post: async (url: string, body: any) => {
    if (url.startsWith("tx_info")) return body._tx_hashes.map((h: string) => txInfo[h]);
    if (url.startsWith("credential_utxos")) return body._payment_credentials[0] === scriptHash ? [...created] : [];
    throw new Error(`Unexpected Koios call ${url}`);
  },
});
const reads = { versions: [{ scriptHash }] };

describe("reads on Koios", () => {
  it("lists a closed payment stream's actions in order with what its payee received, and its label", async () => {
    expect(await history(koios, ids[1], reads)).toMatchObject([
      { txHash: tx("02"), time: 100_000, action: "Create", received: 0n, datum: { paid: 0n }, submittedBy: payer },
      { txHash: tx("03"), time: 200_000, action: "Payout", received: 300n, datum: { paid: 300n }, submittedBy: other },
      { txHash: tx("04"), time: 300_000, action: "Cancel", received: 200n, datum: null, submittedBy: payer },
    ]);
    expect([await label(koios, ids[0], reads), await label(koios, ids[1], reads)]).toEqual(["", "Rent"]);
    expect((await streamsByPayee(koios, payee, reads)).map((e) => e.id)).toEqual([ids[1]]);
  });
});

const yaciOut = (txHash: string, i: number, id: string, d: PaymentStreamDatum) => ({
  tx_hash: txHash,
  output_index: i,
  address: escrowAt,
  amount: [
    { unit: "lovelace", quantity: "5000000" },
    { unit: scriptHash + id, quantity: "1" },
  ],
  inline_datum: encodePaymentStreamDatum(d),
});
const yaciCreated = [yaciOut(tx("02"), 2, ids[0], datum(other, 0n)), yaciOut(tx("02"), 10, ids[1], datum(payee, 0n))];
const yaciTxs: Record<string, { utxos: object; redeemers: object[] }> = {
  [tx("02")]: {
    utxos: { inputs: [], outputs: yaciCreated },
    redeemers: [{ tx_index: 0, purpose: "mint", script_hash: scriptHash, redeemer_data_hash: "create" }],
  },
  [tx("03")]: {
    utxos: { inputs: [yaciCreated[1], yaciCreated[0]], outputs: [yaciOut(tx("03"), 0, ids[1], datum(payee, 300n))] },
    redeemers: [
      { tx_index: 0, purpose: "spend", script_hash: scriptHash, redeemer_data_hash: "pause" },
      { tx_index: 1, purpose: "spend", script_hash: scriptHash, redeemer_data_hash: "payout" },
    ],
  },
};
const redeemerData: Record<string, object> = {
  create: mintRedeemerToData({ type: "Create", seed }),
  pause: spendRedeemerToData("Pause"),
  payout: spendRedeemerToData("Payout"),
};

const yaci = Object.assign(Object.create(YaciProvider.prototype) as YaciProvider, {
  get: async (url: string) => {
    const path = url.split("?")[0]!;
    const [, txHash, part] = path.match(/^txs\/([0-9a-f]+)\/(\w+)$/) ?? [];
    if (txHash && part === "metadata") return [];
    if (txHash) return (yaciTxs[txHash] as Record<string, unknown>)[part!];
    if (path.startsWith("scripts/datum/")) return { json_value: redeemerData[path.slice(14)] };
    if (path === `assets/${scriptHash + ids[1]}/transactions`) return [tx("02"), tx("03")].map((h, i) => ({ tx_hash: h, block_time: i }));
    if (path === `assets/${scriptHash + ids[1]}/history`) return [];
    throw new Error(`Unexpected Yaci call ${url}`);
  },
});

describe("reads on Yaci Store", () => {
  it("matches each spend redeemer to its input in ledger order, output #2 before #10", async () => {
    expect((await history(yaci, ids[1], reads)).map((e) => e.action)).toEqual(["Create", "Payout"]);
  });
});
