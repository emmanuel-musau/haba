import { BrowserWallet, deserializeAddress } from "@meshsdk/core";
import type { Credential } from "haba-off-chain";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { networkId } from "./chain";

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

function credentialOf(address: string): Credential {
  const { pubKeyHash, scriptHash } = deserializeAddress(address);
  return pubKeyHash ? { type: "key", hash: pubKeyHash } : { type: "script", hash: scriptHash };
}

async function open(name: string, wallet: BrowserWallet): Promise<WalletState> {
  if ((await wallet.getNetworkId()) !== networkId) return { status: "wrong-network", name };
  const address = await wallet.getChangeAddress();
  return { status: "connected", name, wallet, address, credential: credentialOf(address) };
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WalletState>({ status: "disconnected" });
  const [installed, setInstalled] = useState<Installed[]>([]);
  const [enabled, setEnabled] = useState<{ name: string; wallet: BrowserWallet } | null>(null);

  useEffect(() => {
    BrowserWallet.getAvailableWallets().then(setInstalled, () => setInstalled([]));
  }, []);

  const connect = useCallback(async (name: string) => {
    setState({ status: "connecting", name });
    try {
      const wallet = await BrowserWallet.enable(name);
      setEnabled({ name, wallet });
      setState(await open(name, wallet));
    } catch {
      setEnabled(null);
      setState({ status: "disconnected" });
    }
  }, []);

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
