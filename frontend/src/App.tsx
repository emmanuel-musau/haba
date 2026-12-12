import { Message, LoadFailed, RefreshFailed, Skeleton, useSkeleton } from "./components/States";
import { AppShell, WalletConnect } from "./components/Shell";
import { StreamList } from "./components/StreamList";
import { copy } from "./copy";
import { useRole } from "./route";
import { type Role, useStreams } from "./streams";
import { useWallet } from "./wallet";

const titles: Record<Role, string> = {
  payer: copy.outgoing.title,
  payee: copy.incoming.title,
  guardian: copy.oversee.title,
};

function RoleView({ role }: { role: Role }) {
  const { state, recheck } = useWallet();
  const connected = state.status === "connected" ? state : null;
  const { streams, failed, refresh } = useStreams(role, connected, recheck);
  const skeleton = useSkeleton(connected !== null && streams === null && !failed);

  if (state.status === "wrong-network") return <Message title={copy.rejections.wrongNetwork} />;
  if (!connected) {
    return <Message title={copy.states.notConnected.title} body={copy.states.notConnected.body} action={<WalletConnect />} />;
  }
  if (streams === null) return failed ? <LoadFailed onRetry={refresh} /> : skeleton ? <Skeleton /> : null;
  return (
    <>
      {failed && <RefreshFailed onRetry={refresh} />}
      {streams.length > 0 ? (
        <StreamList streams={streams} />
      ) : role === "payer" ? (
        <Message title={copy.states.emptyPayer.title} body={copy.states.emptyPayer.body} />
      ) : role === "payee" ? (
        <Message title={copy.states.emptyPayee.title} body={copy.states.emptyPayee.body(connected.address)} />
      ) : (
        <Message title={copy.oversee.empty} />
      )}
    </>
  );
}

export function App() {
  const role = useRole();
  return (
    <AppShell role={role}>
      <h1 className="text-title-l font-extrabold">{titles[role]}</h1>
      <RoleView key={role} role={role} />
    </AppShell>
  );
}
