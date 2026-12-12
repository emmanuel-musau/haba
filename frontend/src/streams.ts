import { type Escrow, label, nextVestingDate, openStreams, streamsByGuardian, streamsByPayee, streamsByPayer } from "haba-off-chain";
import { useCallback, useEffect, useRef, useState } from "react";

import { provider, readOptions } from "./chain";
import { chainNow } from "./clock";
import type { Connected } from "./wallet";

export type Role = "payer" | "payee" | "guardian";

const REFRESH_MS = 20_000n;

const reads: Record<Role, (c: Connected) => Promise<Escrow[]>> = {
  payer: (c) => streamsByPayer(provider, c.credential, readOptions),
  payee: (c) => streamsByPayee(provider, c.address, readOptions),
  guardian: (c) => streamsByGuardian(provider, c.credential, readOptions),
};

const read = (role: Role | "all", connected: Connected | null) =>
  role === "all" ? openStreams(provider, readOptions) : connected ? reads[role](connected) : null;

export type Streams = {
  /** Null until the first read succeeds. */
  streams: Escrow[] | null;
  /** The last read failed; `streams` holds the figures from the one before. */
  failed: boolean;
  refresh(): void;
};

/** The open streams where the wallet has `role`, or every open stream for `all`, read again every 20 s, on focus, on reconnect and when a vesting date passes. */
export function useStreams(role: Role | "all", connected: Connected | null, onRefresh?: () => void): Streams {
  const [state, setState] = useState<{ streams: Escrow[] | null; failed: boolean }>({ streams: null, failed: false });
  const request = useRef(0);

  const refresh = useCallback(() => {
    const pending = read(role, connected);
    if (!pending) return;
    const mine = ++request.current;
    onRefresh?.();
    pending.then(
      (streams) => mine === request.current && setState({ streams: streams.sort((a, b) => a.id.localeCompare(b.id)), failed: false }),
      () => mine === request.current && setState((s) => ({ ...s, failed: true })),
    );
  }, [role, connected, onRefresh]);

  useEffect(() => {
    setState({ streams: null, failed: false });
    refresh();
    const visible = () => document.visibilityState === "visible" && refresh();
    const timer = setInterval(refresh, Number(REFRESH_MS));
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", refresh);
    return () => {
      request.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", refresh);
    };
  }, [refresh]);

  useEffect(() => {
    const now = chainNow();
    const next = (state.streams ?? [])
      .filter((e) => e.datum.payPeriod >= REFRESH_MS)
      .map((e) => nextVestingDate(e.datum, now))
      .reduce<bigint | null>((a, b) => (b === null ? a : a === null || b < a ? b : a), null);
    if (next === null || next - now > BigInt(2 ** 31 - 1)) return;
    const timer = setTimeout(refresh, Number(next - now) + 1000);
    return () => clearTimeout(timer);
  }, [state.streams, refresh]);

  return { ...state, refresh };
}

const references = new Map<string, Promise<string>>();

/** The reference each stream was created with, by ID, read once a session; absent while it loads or when the read fails. */
export function useReferences(ids: string[]): Record<string, string> {
  const [known, setKnown] = useState<Record<string, string>>({});
  const key = ids.join(",");
  useEffect(() => {
    let live = true;
    for (const id of ids) {
      if (!references.has(id)) references.set(id, label(provider, id, readOptions).catch((e) => (references.delete(id), Promise.reject(e))));
      references.get(id)!.then(
        (text) => live && setKnown((k) => (k[id] === text ? k : { ...k, [id]: text })),
        () => {},
      );
    }
    return () => {
      live = false;
    };
  }, [key]);
  return known;
}
