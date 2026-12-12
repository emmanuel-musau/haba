import { useEffect, useSyncExternalStore } from "react";

import { provider } from "./chain";

const MEASURE_MS = 60_000;
/** A computer clock this far past the tip's block time is wrong, not waiting for a block. */
const MAX_BLOCK_AGE_MS = 300_000;

let offset = 0;
let now = BigInt(Date.now());
const listeners = new Set<() => void>();

/** The chain's time in POSIX ms: the computer clock, corrected when it falls outside the tip's block time and five minutes after. */
export const chainNow = () => BigInt(Date.now() + offset);

async function measure() {
  const [tip] = await provider.get("tip");
  const tipMs = Number(tip.block_time) * 1000;
  const local = Date.now();
  offset = local < tipMs || local > tipMs + MAX_BLOCK_AGE_MS ? tipMs - local : 0;
}

function tick() {
  now = chainNow();
  listeners.forEach((l) => l());
}

let started = false;
function start() {
  if (started) return;
  started = true;
  const remeasure = () => measure().then(tick, () => undefined);
  remeasure();
  setInterval(remeasure, MEASURE_MS);
  const align = () => setTimeout(() => (tick(), align()), 1000 - ((Date.now() + offset) % 1000));
  align();
}

const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

/** The chain's time, updated every second. */
export function useChainNow(): bigint {
  useEffect(start, []);
  return useSyncExternalStore(subscribe, () => now);
}
