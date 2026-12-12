import { type ReactNode, useState } from "react";

import { copy } from "../copy";
import { shortAddress } from "../format";
import { navigate, roles, streamPath } from "../route";
import type { Role } from "../streams";
import { useWallet } from "../wallet";
import { Button } from "./States";

function RoleSwitch({ role }: { role?: Role }) {
  return (
    <nav aria-label={copy.everywhere.role} className="flex gap-0.5 rounded-pill bg-surface p-1">
      {roles.map((r) => (
        <a
          key={r}
          href={import.meta.env.BASE_URL + r}
          aria-current={r === role ? "page" : undefined}
          onClick={(e) => (e.preventDefault(), navigate(r))}
          className={`flex items-center rounded-pill px-4 py-[11px] text-[15px] leading-tight transition-colors duration-[120ms] ease-out-quart sm:px-6 ${
            r === role ? "bg-text font-semibold text-bg" : "text-text hover:bg-bg"
          }`}
        >
          {copy.everywhere[r]}
        </a>
      ))}
    </nav>
  );
}

/** The installed wallets in an inline panel under the button. */
export function WalletConnect() {
  const { state, installed, connect } = useWallet();
  const [open, setOpen] = useState(false);
  const busy = state.status === "connecting";
  return (
    <div className="relative">
      <Button onClick={() => setOpen(!open)}>{busy ? copy.everywhere.connecting : copy.everywhere.connectWallet}</Button>
      {open && (
        <div className="absolute right-0 z-10 mt-2 w-72 rounded-inner border border-border-strong bg-surface p-2 shadow-lg">
          {installed.length === 0 ? (
            <p className="p-3 text-small text-text-2">{copy.everywhere.noWallet}</p>
          ) : (
            <ul aria-label={copy.everywhere.chooseWallet}>
              {installed.map((w) => (
                <li key={w.id}>
                  <button
                    type="button"
                    onClick={() => (setOpen(false), connect(w.id))}
                    className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left hover:bg-bg"
                  >
                    <img src={w.icon} alt="" className="size-6" />
                    {w.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function AccountMenu({ address }: { address: string }) {
  const { disconnect } = useWallet();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyAddress = () =>
    navigator.clipboard.writeText(address).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)));
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={copy.everywhere.accountMenu}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="figures h-11 rounded-pill bg-surface px-[18px] text-[15px]"
      >
        {shortAddress(address)}
      </button>
      {open && (
        <div className="absolute right-0 z-10 mt-2 flex w-72 flex-col gap-1 rounded-inner border border-border-strong bg-surface p-2 shadow-lg">
          <p className="figures break-all px-3 py-2 text-micro text-text-2">{address}</p>
          <button type="button" onClick={copyAddress} className="min-h-11 rounded-control px-3 text-left text-small hover:bg-bg">
            {copied ? copy.everywhere.copied : copy.everywhere.copyAddress}
          </button>
          <button
            type="button"
            onClick={() => (setOpen(false), disconnect())}
            className="min-h-11 rounded-control px-3 text-left text-small hover:bg-bg"
          >
            {copy.everywhere.disconnect}
          </button>
        </div>
      )}
    </div>
  );
}

/** A link to payment stream `id`'s public page. */
export function StreamLink({ id, className = "underline", children }: { id: string; className?: string; children: ReactNode }) {
  return (
    <a href={import.meta.env.BASE_URL + streamPath(id)} onClick={(e) => (e.preventDefault(), navigate(streamPath(id)))} className={className}>
      {children}
    </a>
  );
}

/** The page frame: the brand linking home, the role switch once a wallet is connected, and the wallet. */
export function AppShell({ role, children }: { role?: Role; children: ReactNode }) {
  const { state } = useWallet();
  return (
    <div className="mx-auto flex min-h-screen max-w-[90rem] flex-col gap-[14px] px-4 pt-4 pb-10 sm:gap-[22px] sm:px-10 sm:pt-5 sm:pb-14">
      <header className="flex min-h-11 flex-wrap items-center justify-between gap-6 sm:h-14">
        <a
          href={import.meta.env.BASE_URL}
          onClick={(e) => (e.preventDefault(), navigate(""))}
          className="font-display text-[26px] font-extrabold tracking-[-0.045em] sm:text-[30px]"
        >
          {copy.everywhere.brand}
        </a>
        {state.status === "connected" && <RoleSwitch role={role} />}
        {state.status === "connected" ? <AccountMenu address={state.address} /> : <WalletConnect />}
      </header>
      <main className="flex flex-col gap-6">{children}</main>
    </div>
  );
}
