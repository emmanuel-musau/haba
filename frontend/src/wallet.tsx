import { BrowserWallet } from "@meshsdk/core";
import type { Credential } from "haba-off-chain";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { networkId } from "./chain";
import { credentialOf } from "./terms";

type Installed = Awaited<ReturnType<typeof BrowserWallet.getAvailableWallets>>[number];

export type Connected = { name: string; wallet: BrowserWallet; address: string; credential: Credential };

export type WalletState =
  | { status: "disconnected" }
  | { status: "connecting"; name: string }
  | { status: "wrong-network"; name: string }
  | ({ status: "connected" } & Connected);

type WalletContext = {
  state: WalletState;
  installed: Installed[];
  connect(name: string): Promise<void>;
  disconnect(): void;
  /** Checks the connected wallet's network again; a wallet signals no change of network on its own. */
  recheck(): Promise<void>;
};

const Context = createContext<WalletContext | null>(null);

const REMEMBERED = "haba.wallet";

type Cip30 = Record<string, { isEnabled(): Promise<boolean> } | undefined>;

const storage = {
  get: () => {
    try {
      return localStorage.getItem(REMEMBERED);
    } catch {
      return null;
    }
  },
  set: (name: string | null) => {
    try {
      if (name === null) localStorage.removeItem(REMEMBERED);
      else localStorage.setItem(REMEMBERED, name);
    } catch {
      // shortcut: a browser that blocks storage connects by hand each visit
    }
  },
};

const RESTORE_WAIT_MS = 5_000;

/** Whether the wallet `name` can be enabled again without asking: installed, and still trusting this site (CIP-30 `isEnabled`) within `waitMs`. */
export async function canRestore(
  name: string | null,
  installed: { id: string }[],
  cardano: Cip30 | undefined,
  waitMs = RESTORE_WAIT_MS,
): Promise<boolean> {
  if (name === null || !installed.some((w) => w.id === name)) return false;
  try {
    const answer = cardano?.[name]?.isEnabled() ?? Promise.resolve(false);
    const late = new Promise<false>((resolve) => setTimeout(resolve, waitMs, false));
    return (await Promise.race([answer, late])) === true;
  } catch {
    return false;
  }
}

async function open(name: string, wallet: BrowserWallet): Promise<WalletState> {
  if ((await wallet.getNetworkId()) !== networkId) return { status: "wrong-network", name };
  const address = await wallet.getChangeAddress();
  return { status: "connected", name, wallet, address, credential: credentialOf(address) };
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WalletState>(() => {
    const name = storage.get();
    return name === null ? { status: "disconnected" } : { status: "connecting", name };
  });
  const [installed, setInstalled] = useState<Installed[]>([]);
  const [enabled, setEnabled] = useState<{ name: string; wallet: BrowserWallet } | null>(null);
  const latest = useRef(0);

  const connect = useCallback(async (name: string) => {
    const call = ++latest.current;
    setState({ status: "connecting", name });
    try {
      const wallet = await BrowserWallet.enable(name);
      if (call !== latest.current) return;
      storage.set(name);
      setEnabled({ name, wallet });
      const next = await open(name, wallet);
      if (call === latest.current) setState(next);
    } catch {
      if (call !== latest.current) return;
      storage.set(null);
      setEnabled(null);
      setState({ status: "disconnected" });
    }
  }, []);

  useEffect(() => {
    BrowserWallet.getAvailableWallets().then(
      async (list) => {
        setInstalled(list);
        const name = storage.get();
        const before = latest.current;
        const restore = await canRestore(name, list, window.cardano as unknown as Cip30 | undefined);
        if (latest.current !== before) return;
        if (restore) return connect(name!);
        if (list.some((w) => w.id === name)) storage.set(null);
        setState((s) => (s.status === "connecting" && s.name === name ? { status: "disconnected" } : s));
      },
      () => {
        setInstalled([]);
        setState((s) => (s.status === "connecting" ? { status: "disconnected" } : s));
      },
    );
  }, [connect]);

  const recheck = useCallback(async () => {
    if (!enabled) return;
    const next = await open(enabled.name, enabled.wallet).catch((): WalletState => ({ status: "disconnected" }));
    setState((prev) =>
      prev.status === next.status && (prev.status !== "connected" || next.status !== "connected" || prev.address === next.address)
        ? prev
        : next,
    );
  }, [enabled]);

  const disconnect = useCallback(() => {
    latest.current++;
    storage.set(null);
    setEnabled(null);
    setState({ status: "disconnected" });
  }, []);

  const value = useMemo(() => ({ state, installed, connect, disconnect, recheck }), [state, installed, connect, disconnect, recheck]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useWallet(): WalletContext {
  const context = useContext(Context);
  if (!context) throw new Error("useWallet outside WalletProvider");
  return context;
}
