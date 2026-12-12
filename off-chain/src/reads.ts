import { bech32 } from "bech32";
import { deserializeAddress, hexToBytes, KoiosProvider, type UTxO, YaciProvider } from "@meshsdk/core";

import { paymentStreamId } from "./create.js";
import { type Credential, mintRedeemerFromData, type PaymentStreamDatum, spendRedeemerFromData, type SpendRedeemer } from "./datum.js";
import { type Escrow, networkIdOf, readEscrow, type ScriptVersion, unitOf } from "./escrow.js";

type Json = any;

/** The provider the reads query: Koios, or Yaci Store on a devnet (D15). */
export type ReadProvider = KoiosProvider | YaciProvider;

export type ReadOptions = { versions: Pick<ScriptVersion, "scriptHash">[] };

/** One transaction in a payment stream's life. */
export type StreamEvent = {
  txHash: string;
  /** Block time, POSIX ms. */
  time: number;
  action: "Create" | SpendRedeemer;
  /** The streamed asset the payee's address received in outputs tagged with the ID. */
  received: bigint;
  /** The escrow's datum after the transaction; null once the ID is burned. */
  datum: PaymentStreamDatum | null;
  /** The address of the first input outside the script, which paid for the transaction; null when it has none. */
  submittedBy: string | null;
};

type ChainTx = {
  hash: string;
  inputs: UTxO[];
  outputs: UTxO[];
  /** Spend redeemers by `txHash#outputIndex` of the input. */
  spends: Map<string, Json>;
  /** Mint redeemers by policy. */
  mints: Map<string, Json>;
  msg?: string[];
};

type Indexer = {
  credentialUtxos(hash: string): Promise<UTxO[]>;
  assetUtxos(unit: string): Promise<UTxO[]>;
  /** Every transaction that minted, moved or burned `unit`, with its block time in ms. */
  assetTxs(unit: string): Promise<{ hash: string; time: number }[]>;
  txs(hashes: string[], policy: string): Promise<ChainTx[]>;
};

const refKey = (u: { txHash: string; outputIndex: number }) => `${u.txHash}#${u.outputIndex}`;
const PAGE = 1000;

function koios(provider: KoiosProvider): Indexer {
  const paged = async (path: string, body?: object) => {
    const rows: Json[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const url = `${path}${path.includes("?") ? "&" : "?"}limit=${PAGE}&offset=${offset}`;
      const page: Json[] = body ? await provider.post(url, body) : await provider.get(url);
      rows.push(...page);
      if (page.length < PAGE) return rows;
    }
  };
  const utxo = (u: Json, address: string): UTxO => ({
    input: { txHash: u.tx_hash, outputIndex: u.tx_index },
    output: {
      address,
      amount: [
        { unit: "lovelace", quantity: String(u.value) },
        ...(u.asset_list ?? []).map((a: Json) => ({ unit: a.policy_id + a.asset_name, quantity: String(a.quantity) })),
      ],
      plutusData: u.inline_datum?.bytes ?? undefined,
    },
  });
  const utxos = async (path: string, body: object) => (await paged(path, { ...body, _extended: true })).map((u) => utxo(u, u.address));
  return {
    credentialUtxos: (hash) => utxos("credential_utxos", { _payment_credentials: [hash] }),
    assetUtxos: (unit) => utxos("asset_utxos", { _asset_list: [[unit.slice(0, 56), unit.slice(56)]] }),
    assetTxs: async (unit) =>
      (await paged(`asset_txs?_asset_policy=${unit.slice(0, 56)}&_asset_name=${unit.slice(56)}&_history=true`)).map((t) => ({
        hash: t.tx_hash,
        time: t.block_time * 1000,
      })),
    txs: async (hashes) => {
      const infos: Json[] = [];
      for (let i = 0; i < hashes.length; i += 50) {
        infos.push(
          ...(await provider.post("tx_info", {
            _tx_hashes: hashes.slice(i, i + 50),
            _inputs: true,
            _metadata: true,
            _assets: true,
            _withdrawals: false,
            _certs: false,
            _scripts: true,
            _bytecode: true,
          })),
        );
      }
      return infos.map((t) => {
        const contracts: Json[] = t.plutus_contracts ?? [];
        const redeemer = (c: Json) => c.input.redeemer.datum.value;
        return {
          hash: t.tx_hash,
          inputs: t.inputs.map((u: Json) => utxo(u, u.payment_addr.bech32)),
          outputs: t.outputs.map((u: Json) => utxo(u, u.payment_addr.bech32)),
          spends: new Map(
            contracts.filter((c) => c.spends_input).map((c) => [refKey({ txHash: c.spends_input.tx_hash, outputIndex: c.spends_input.tx_index }), redeemer(c)]),
          ),
          mints: new Map(contracts.filter((c) => c.input.redeemer.purpose === "mint").map((c) => [c.script_hash, redeemer(c)])),
          msg: t.metadata?.["674"]?.msg,
        };
      });
    },
  };
}

function yaci(provider: YaciProvider): Indexer {
  const paged = async (path: string) => {
    const rows: Json[] = [];
    for (let page = 1; ; page++) {
      const batch: Json[] = await provider.get(`${path}${path.includes("?") ? "&" : "?"}count=100&page=${page}`);
      rows.push(...batch);
      if (batch.length < 100) return rows;
    }
  };
  const utxo = (u: Json): UTxO => ({
    input: { txHash: u.tx_hash, outputIndex: Number(u.output_index) },
    output: {
      address: u.address,
      amount: u.amount.map((a: Json) => ({ unit: a.unit, quantity: String(a.quantity) })),
      plutusData: u.inline_datum ?? undefined,
    },
  });
  const addressUtxos = async (address: string) => (await paged(`addresses/${address}/utxos`)).map(utxo);
  const redeemerData = async (r: Json) => (await provider.get(`scripts/datum/${r.redeemer_data_hash}`)).json_value;
  return {
    // Yaci Store reads a bech32 `addr_vkh` as a payment credential, script hashes included.
    credentialUtxos: (hash) => addressUtxos(bech32.encode("addr_vkh", bech32.toWords(hexToBytes(hash)))),
    assetUtxos: async (unit) => (await paged(`assets/${unit}/utxos`)).map(utxo),
    // `transactions` leaves out the transaction that burns the unit; `history` has it.
    assetTxs: async (unit) => {
      const listed = [...(await paged(`assets/${unit}/transactions`)), ...(await paged(`assets/${unit}/history`))];
      return [...new Map(listed.map((t) => [t.tx_hash, { hash: t.tx_hash as string, time: t.block_time * 1000 }])).values()];
    },
    txs: (hashes, policy) =>
      Promise.all(
        hashes.map(async (hash) => {
          const [{ inputs, outputs }, redeemers, metadata] = await Promise.all([
            provider.get(`txs/${hash}/utxos`),
            provider.get(`txs/${hash}/redeemers`),
            provider.get(`txs/${hash}/metadata`),
          ]);
          const spent = (inputs as Json[]).map(utxo);
          const sorted = [...spent].sort(
            (a, b) => (a.input.txHash < b.input.txHash ? -1 : a.input.txHash > b.input.txHash ? 1 : a.input.outputIndex - b.input.outputIndex),
          );
          const ours = (redeemers as Json[]).filter((r) => r.script_hash === policy);
          const spends = await Promise.all(
            ours.filter((r) => r.purpose === "spend").map(async (r) => [refKey(sorted[r.tx_index]!.input), await redeemerData(r)] as const),
          );
          const mints = await Promise.all(ours.filter((r) => r.purpose === "mint").map(async (r) => [policy, await redeemerData(r)] as const));
          return {
            hash,
            inputs: spent,
            outputs: (outputs as Json[]).map(utxo),
            spends: new Map(spends),
            mints: new Map(mints),
            msg: (metadata as Json[]).find((m) => m.label === "674")?.json_metadata?.msg,
          };
        }),
      ),
  };
}

const indexer = (provider: ReadProvider): Indexer => (provider instanceof KoiosProvider ? koios(provider) : yaci(provider));

const escrows = (utxos: UTxO[]) =>
  utxos.map((u) => readEscrow(u, networkIdOf(u.output.address))).filter((e): e is Escrow => e !== null);

/** Whether `a` is the credential `b`. */
export const sameCredential = (a: Credential | null, b: Credential) => a?.type === b.type && a.hash === b.hash;

/** Every open payment stream of the versions, found by scanning the script credentials' UTxOs. */
export const openStreams = async (provider: ReadProvider, { versions }: ReadOptions): Promise<Escrow[]> => {
  const ix = indexer(provider);
  return escrows((await Promise.all(versions.map((v) => ix.credentialUtxos(v.scriptHash)))).flat());
};

/** The open payment streams `payer` created, found by scanning the script credentials' UTxOs (D20). */
export const streamsByPayer = async (provider: ReadProvider, payer: Credential, opts: ReadOptions): Promise<Escrow[]> =>
  (await openStreams(provider, opts)).filter((e) => sameCredential(e.datum.payer, payer));

/** The open payment streams paying `address`, found by scanning the script credentials' UTxOs (D20). */
export const streamsByPayee = async (provider: ReadProvider, address: string, opts: ReadOptions): Promise<Escrow[]> =>
  (await openStreams(provider, opts)).filter((e) => e.datum.payee === address);

/** The open payment streams `guardian` guards, found by scanning the script credentials' UTxOs (D20). */
export const streamsByGuardian = async (provider: ReadProvider, guardian: Credential, opts: ReadOptions): Promise<Escrow[]> =>
  (await openStreams(provider, opts)).filter((e) => sameCredential(e.datum.guardian, guardian));

/** The open payment stream `id`, or null once it is closed or when no version minted it. */
export async function stream(provider: ReadProvider, id: string, { versions }: ReadOptions): Promise<Escrow | null> {
  const ix = indexer(provider);
  for (const { scriptHash } of versions) {
    const [found] = escrows(await ix.assetUtxos(scriptHash + id));
    if (found) return found;
  }
  return null;
}

/** The transactions of payment stream `id`, from its create on, ordered by the escrow each one spends. */
async function streamTxs(provider: ReadProvider, id: string, { versions }: ReadOptions) {
  const ix = indexer(provider);
  for (const { scriptHash } of versions) {
    const unit = scriptHash + id;
    const listed = await ix.assetTxs(unit);
    if (listed.length === 0) continue;
    const times = new Map(listed.map((t) => [t.hash, t.time]));
    const txs = await ix.txs([...times.keys()], scriptHash);
    const holds = (u: UTxO) => u.output.amount.some((a) => a.unit === unit);
    const bySpent = new Map(txs.flatMap((tx) => tx.inputs.filter(holds).map((u) => [refKey(u.input), tx] as const)));
    const ordered: { tx: ChainTx; time: number }[] = [];
    let tx = txs.find((t) => t.mints.has(scriptHash) && !t.inputs.some(holds));
    while (tx) {
      ordered.push({ tx, time: times.get(tx.hash)! });
      const escrow = tx.outputs.find(holds);
      tx = escrow && bySpent.get(refKey(escrow.input));
    }
    return { scriptHash, unit, ordered };
  }
  return null;
}

/** Every action on payment stream `id` with what the payee received, oldest first, kept after it closes. */
export async function history(provider: ReadProvider, id: string, opts: ReadOptions): Promise<StreamEvent[]> {
  const found = await streamTxs(provider, id, opts);
  if (!found) return [];
  const tag = "5820" + id;
  return found.ordered.map(({ tx, time }) => {
    const read = (u: UTxO | undefined) => (u ? readEscrow(u, networkIdOf(u.output.address)) : null);
    const holds = (u: UTxO) => u.output.amount.some((a) => a.unit === found.unit);
    const before = read(tx.inputs.find(holds));
    const after = read(tx.outputs.find(holds));
    const { payee, asset } = (before ?? after)!.datum;
    const { unit } = unitOf(asset);
    const received = tx.outputs
      .filter((u) => u.output.address === payee && u.output.plutusData === tag)
      .reduce((sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? 0), 0n);
    const action = before ? spendRedeemerFromData(tx.spends.get(refKey(before.utxo.input))) : "Create";
    const submittedBy = tx.inputs.find((u) => deserializeAddress(u.output.address).scriptHash !== found.scriptHash)?.output.address ?? null;
    return { txHash: tx.hash, time, action, received, datum: after?.datum ?? null, submittedBy };
  });
}

/** The CIP-20 label payment stream `id` was created with, empty when it has none (D16). */
export async function label(provider: ReadProvider, id: string, opts: ReadOptions): Promise<string> {
  const found = await streamTxs(provider, id, opts);
  const create = found?.ordered[0]?.tx;
  const redeemer = create && mintRedeemerFromData(create.mints.get(found.scriptHash));
  if (!create?.msg || redeemer?.type !== "Create") return "";
  const i = create.msg.findIndex((_, i) => paymentStreamId(redeemer.seed, i) === id);
  return i >= 0 ? create.msg[i]! : "";
}
