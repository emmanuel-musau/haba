import { useState } from "react";

import { CreateStream } from "./components/CreateStream";
import { PayeeStream } from "./components/PayeeStream";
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
  const skeleton = useSkeleton(
    connected !== null && streams === null && !failed,
  );

  if (state.status === "wrong-network")
    return <Message title={copy.rejections.wrongNetwork} />;
  if (!connected) {
    return (
      <Message
        title={copy.states.notConnected.title}
        body={copy.states.notConnected.body}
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
      {streams.length > 0 ? (
        <StreamList
          streams={streams}
          extra={
            role === "payee"
              ? (e) => (
                  <PayeeStream
                    escrow={e}
                    connected={connected}
                    onChanged={refresh}
                  />
                )
              : undefined
          }
        />
      ) : role === "payee" ? (
        <Message
          title={copy.states.emptyPayee.title}
          body={copy.states.emptyPayee.body(connected.address)}
        />
      ) : (
        <Message title={copy.oversee.empty} />
      )}
    </>
  );
}

/** Outgoing payments: the create panel, open by default while there are no streams, and the table of streams. */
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
  return (
    <>
      {failed && <RefreshFailed onRetry={refresh} />}
      {streams.length === 0 && !creating && (
        <Message
          title={copy.states.emptyPayer.title}
          body={copy.states.emptyPayer.body}
        />
      )}
      {streams.length === 0 && creating && (
        <div className="flex flex-col gap-2">
          <h2 className="text-title-m font-extrabold">
            {copy.states.emptyPayer.title}
          </h2>
          <p className="max-w-prose text-text-2">
            {copy.states.emptyPayer.body}
          </p>
        </div>
      )}
      {creating ? (
        <CreateStream
          connected={connected}
          onCreated={refresh}
          onClose={() => setCreating(false)}
        />
      ) : (
        <div>
          <Button onClick={() => setCreating(true)}>{copy.create.title}</Button>
        </div>
      )}
      {streams.length > 0 && (
        <StreamTable
          streams={streams}
          connected={connected}
          onChanged={refresh}
        />
      )}
    </>
  );
}

export function App() {
  const id = useStreamId();
  return id === null ? (
    <RolePage />
  ) : (
    <AppShell>
      <h1 className="text-title-l font-extrabold">{copy.publicPage.title}</h1>
      <PublicStream key={id} id={id} />
    </AppShell>
  );
}

function RolePage() {
  const role = useRole();
  return (
    <AppShell role={role}>
      <h1 className="text-title-l font-extrabold">{titles[role]}</h1>
      <RoleView key={role} role={role} />
    </AppShell>
  );
}
