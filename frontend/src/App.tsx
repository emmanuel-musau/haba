import { useState } from "react";

import { CreateStream } from "./components/CreateStream";
import { PayeeStream } from "./components/PayeeStream";
import { Home } from "./components/Home";
import { PublicStream } from "./components/PublicStream";
import {
  Button,
  Message,
  LoadFailed,
  RefreshFailed,
  Skeleton,
  useSkeleton,
} from "./components/States";
import { AppShell, WalletConnect } from "./components/Shell";
import { TxPanel } from "./components/TxPanel";
import { StreamList } from "./components/StreamList";
import { StreamTable } from "./components/StreamTable";
import { copy } from "./copy";
import { useRole, useStreamId } from "./route";
import { type Role, type Streams, useStreams } from "./streams";
import { type Connected, useWallet } from "./wallet";

const titles: Record<Role, string> = {
  payer: copy.outgoing.title,
  payee: copy.incoming.title,
  guardian: copy.oversee.title,
};

function RoleView({ role }: { role: Role }) {
  const { state, recheck } = useWallet();
  const connected = state.status === "connected" ? state : null;
  const { streams, failed, refresh } = useStreams(role, connected, recheck);
  const [cancelled, setCancelled] = useState<string | null>(null);
  const skeleton = useSkeleton(
    connected !== null && streams === null && !failed,
  );

  if (state.status === "wrong-network")
    return (
      <Message
        tone="warning"
        title={copy.rejections.wrongNetwork}
        action={<Button onClick={recheck}>{copy.everywhere.tryAgain}</Button>}
      />
    );
  if (!connected) {
    return (
      <Message
        title={copy.states.notConnected.title}
        action={<WalletConnect />}
      />
    );
  }
  if (streams === null)
    return failed ? (
      <LoadFailed onRetry={refresh} />
    ) : skeleton ? (
      <Skeleton />
    ) : null;
  if (role === "guardian")
    return (
      <>
        {failed && <RefreshFailed onRetry={refresh} />}
        {streams.length > 0 ? (
          <StreamTable
            role="guardian"
            streams={streams}
            connected={connected}
            onChanged={refresh}
          />
        ) : (
          <>
            <h1 className="text-title-l font-extrabold">{titles.guardian}</h1>
            <Message title={copy.oversee.empty} />
          </>
        )}
      </>
    );
  if (role === "payer")
    return (
      <PayerView
        connected={connected}
        streams={streams}
        failed={failed}
        refresh={refresh}
      />
    );
  return (
    <>
      {failed && <RefreshFailed onRetry={refresh} />}
      {cancelled && (
        <TxPanel
          state={{ step: "confirmed", txHash: cancelled }}
          outcome={() => null}
          onSign={() => {}}
          onBack={() => {}}
          onClose={() => setCancelled(null)}
        />
      )}
      {streams.length > 0 ? (
        <StreamList
          streams={streams}
          extra={(e) => (
            <PayeeStream
              escrow={e}
              connected={connected}
              onChanged={refresh}
              onCancelled={(txHash) => {
                setCancelled(txHash);
                refresh();
              }}
            />
          )}
        />
      ) : (
        <Message
          title={copy.states.emptyPayee.title}
          body={copy.states.emptyPayee.body(connected.address)}
        />
      )}
    </>
  );
}

/** Outgoing payments: the stream table, or the create screen, open by default while there are no streams. */
function PayerView({
  connected,
  streams,
  failed,
  refresh,
}: { connected: Connected; streams: NonNullable<Streams["streams"]> } & Omit<
  Streams,
  "streams"
>) {
  const [creating, setCreating] = useState(streams.length === 0);
  if (creating)
    return (
      <CreateStream
        connected={connected}
        onCreated={refresh}
        onClose={() => setCreating(false)}
      />
    );
  const create = (
    <Button onClick={() => setCreating(true)}>{copy.create.title}</Button>
  );
  return (
    <>
      {failed && <RefreshFailed onRetry={refresh} />}
      {streams.length === 0 ? (
        <>
          <h1 className="text-title-l font-extrabold">{titles.payer}</h1>
          <Message
            title={copy.states.emptyPayer.title}
            body={copy.states.emptyPayer.body}
            action={create}
          />
        </>
      ) : (
        <StreamTable
          role="payer"
          streams={streams}
          connected={connected}
          onChanged={refresh}
          actions={create}
        />
      )}
    </>
  );
}

export function App() {
  const id = useStreamId();
  const role = useRole();
  if (id !== null)
    return (
      <AppShell>
        <PublicStream key={id} id={id} />
      </AppShell>
    );
  if (role !== null) return <RolePage role={role} />;
  return (
    <AppShell>
      <Home />
    </AppShell>
  );
}

function RolePage({ role }: { role: Role }) {
  return (
    <AppShell role={role}>
      {role === "payee" && (
        <h1 className="text-title-l font-extrabold">{titles[role]}</h1>
      )}
      <RoleView key={role} role={role} />
    </AppShell>
  );
}
