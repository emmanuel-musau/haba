import {
  conStr,
  deserializeAddress,
  deserializeDatum,
  integer,
  byteString,
  PlutusData,
  pubKeyAddress,
  scriptAddress,
  serializeAddressObj,
  serializeData,
} from "@meshsdk/core";

export type Credential = { type: "key" | "script"; hash: string };

/** A payment stream's terms, as held in its escrow's inline datum. Addresses are bech32; times are POSIX ms. */
export type PaymentStreamDatum = {
  payer: Credential;
  refundTo: string;
  payee: string;
  guardian: Credential | null;
  asset: { policy: string; name: string; total: bigint };
  start: bigint;
  end: bigint;
  payPeriod: bigint;
  pausedAt: bigint | null;
  pausedFor: bigint;
  paidPeriods: bigint;
  paid: bigint;
  kind: Kind;
};

/** A continuous payment stream earns over its whole length; a clocked one only while its payee is clocked in (D29). */
export type Kind = { type: "continuous" } | { type: "clocked"; workMs: bigint; clockedInAt: bigint | null };

export type SpendRedeemer = "Pause" | "Resume" | "TopUp" | "Cancel" | "Payout" | "ClockIn" | "ClockOut";

export type MintRedeemer =
  | { type: "Create"; seed: { txHash: string; outputIndex: number } }
  | { type: "Close" };

/** The `current` value of the ContractsLibrary settings UTxO. */
export type FeeConfig = { feeBps: bigint; treasury: string };

const SPEND_REDEEMERS: SpendRedeemer[] = ["Pause", "Resume", "TopUp", "Cancel", "Payout", "ClockIn", "ClockOut"];

type Json = any;
const show = (json: Json) => JSON.stringify(json, (_, v) => (typeof v === "bigint" ? v.toString() : v));

const index = (json: Json): number | undefined =>
  json?.fields === undefined ? undefined : Number(json.constructor);

const constr = (json: Json, i: number, arity: number): Json[] => {
  if (index(json) !== i || json.fields.length !== arity) {
    throw new Error(`Expected constructor ${i} with ${arity} fields, got ${show(json)}`);
  }
  return json.fields;
};

const toInt = (json: Json): bigint => {
  if (json?.int === undefined) throw new Error(`Expected an integer, got ${show(json)}`);
  return BigInt(json.int);
};

const toBytes = (json: Json): string => {
  if (typeof json?.bytes !== "string") throw new Error(`Expected bytes, got ${show(json)}`);
  return json.bytes;
};

const option = <T>(value: T | null, encode: (v: T) => PlutusData): PlutusData =>
  value === null ? conStr(1, []) : conStr(0, [encode(value)]);

const fromOption = <T>(json: Json, decode: (j: Json) => T): T | null =>
  index(json) === 1 ? (constr(json, 1, 0), null) : decode(constr(json, 0, 1)[0]);

const credential = (c: Credential): PlutusData =>
  conStr(c.type === "key" ? 0 : 1, [byteString(c.hash)]);

const fromCredential = (json: Json): Credential => {
  const type = index(json) === 0 ? "key" : "script";
  return { type, hash: toBytes(constr(json, type === "key" ? 0 : 1, 1)[0]) };
};

const address = (bech32: string): PlutusData => {
  const networkId = bech32.startsWith("addr_test1") ? 0 : bech32.startsWith("addr1") ? 1 : undefined;
  if (networkId === undefined) throw new Error(`Not a payment address: ${bech32}`);
  const a = deserializeAddress(bech32);
  const stake = a.stakeCredentialHash || a.stakeScriptCredentialHash;
  const isScriptStake = !!a.stakeScriptCredentialHash;
  const data = a.pubKeyHash
    ? pubKeyAddress(a.pubKeyHash, stake, isScriptStake)
    : scriptAddress(a.scriptHash, stake, isScriptStake);
  if (serializeAddressObj(data, networkId) !== bech32) throw new Error(`Address cannot be held in a datum: ${bech32}`);
  return data;
};

const fromAddress = (json: Json, networkId: number): string => serializeAddressObj(json, networkId);

const kind = (k: Kind): PlutusData =>
  k.type === "continuous" ? conStr(0, []) : conStr(1, [integer(k.workMs), option(k.clockedInAt, integer)]);

function fromKind(json: Json): Kind {
  if (index(json) === 0) return (constr(json, 0, 0), { type: "continuous" });
  const f = constr(json, 1, 2);
  return { type: "clocked", workMs: toInt(f[0]), clockedInAt: fromOption(f[1], toInt) };
}

export function paymentStreamDatumToData(d: PaymentStreamDatum): PlutusData {
  return conStr(0, [
    credential(d.payer),
    address(d.refundTo),
    address(d.payee),
    option(d.guardian, credential),
    conStr(0, [byteString(d.asset.policy), byteString(d.asset.name), integer(d.asset.total)]),
    integer(d.start),
    integer(d.end),
    integer(d.payPeriod),
    option(d.pausedAt, integer),
    integer(d.pausedFor),
    integer(d.paidPeriods),
    integer(d.paid),
    kind(d.kind),
  ]);
}

export function paymentStreamDatumFromData(json: Json, networkId: number): PaymentStreamDatum {
  const f = constr(json, 0, 13);
  const asset = constr(f[4], 0, 3);
  return {
    payer: fromCredential(f[0]),
    refundTo: fromAddress(f[1], networkId),
    payee: fromAddress(f[2], networkId),
    guardian: fromOption(f[3], fromCredential),
    asset: { policy: toBytes(asset[0]), name: toBytes(asset[1]), total: toInt(asset[2]) },
    start: toInt(f[5]),
    end: toInt(f[6]),
    payPeriod: toInt(f[7]),
    pausedAt: fromOption(f[8], toInt),
    pausedFor: toInt(f[9]),
    paidPeriods: toInt(f[10]),
    paid: toInt(f[11]),
    kind: fromKind(f[12]),
  };
}

/** CBOR hex of a payment stream datum, for an inline datum. */
export const encodePaymentStreamDatum = (d: PaymentStreamDatum): string =>
  serializeData(paymentStreamDatumToData(d), "JSON");

/** Decode an escrow's inline datum CBOR. `networkId` sets the addresses' bech32 prefix. */
export const decodePaymentStreamDatum = (cbor: string, networkId: number): PaymentStreamDatum =>
  paymentStreamDatumFromData(deserializeDatum(cbor), networkId);

export const spendRedeemerToData = (r: SpendRedeemer): PlutusData =>
  conStr(SPEND_REDEEMERS.indexOf(r), []);

export function spendRedeemerFromData(json: Json): SpendRedeemer {
  const i = index(json) ?? -1;
  constr(json, i, 0);
  const r = SPEND_REDEEMERS[i];
  if (!r) throw new Error(`Unknown spend redeemer ${show(json)}`);
  return r;
}

export const mintRedeemerToData = (r: MintRedeemer): PlutusData =>
  r.type === "Create"
    ? conStr(0, [conStr(0, [byteString(r.seed.txHash), integer(r.seed.outputIndex)])])
    : conStr(1, []);

export function mintRedeemerFromData(json: Json): MintRedeemer {
  if (index(json) === 1) return (constr(json, 1, 0), { type: "Close" });
  const seed = constr(constr(json, 0, 1)[0], 0, 2);
  return { type: "Create", seed: { txHash: toBytes(seed[0]), outputIndex: Number(toInt(seed[1])) } };
}

export const feeConfigToData = (c: FeeConfig): PlutusData =>
  conStr(0, [integer(c.feeBps), address(c.treasury)]);

export function feeConfigFromData(json: Json, networkId: number): FeeConfig {
  const f = constr(json, 0, 2);
  return { feeBps: toInt(f[0]), treasury: fromAddress(f[1], networkId) };
}
