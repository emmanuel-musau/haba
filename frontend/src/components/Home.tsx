import { useChainNow } from "../clock";
import { copy } from "../copy";
import { assetInfo } from "../format";
import { type Status, statusOf } from "../status";
import { useStreams } from "../streams";
import { totalsByAsset } from "../totals";
import { Hero, StatusPill, Tiles } from "./Balance";
import { LoadFailed, Message, Skeleton, useSkeleton } from "./States";
import { StreamList } from "./StreamList";

const order = Object.keys(copy.status) as Status[];

/** Every open payment stream: the protocol's real-time balance per asset, a count per status and each stream as a card. */
export function Home() {
  const { streams, failed, refresh } = useStreams("all", null);
  const now = useChainNow();
  const skeleton = useSkeleton(streams === null && !failed);

  if (streams === null) return failed ? <LoadFailed onRetry={refresh} /> : skeleton ? <Skeleton /> : null;
  if (streams.length === 0) return <Message title={copy.home.empty.title} body={copy.home.empty.body} />;

  const totals = totalsByAsset(
    streams.map((s) => s.datum),
    now,
  );
  const counts = new Map<Status, number>();
  for (const { datum } of streams) {
    const status = statusOf(datum, now);
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }

  return (
    <>
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <h1 className="text-title-l font-extrabold">{copy.home.title}</h1>
      </header>
      <section className="grid items-start gap-[14px] sm:gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-[14px] sm:gap-4">
          {totals.map((t) => (
            <div key={assetInfo(t.asset).ticker} className="flex flex-col gap-[14px] sm:gap-4">
              <Hero
                figure="accrued"
                quantity={t.accrued}
                asset={t.asset}
                pill={<span className="rounded-pill border border-ink/30 py-[5px] px-3 text-[13px] text-ink">{copy.home.streams(t.streams)}</span>}
              />
              <Tiles split={t} figures={["vested", "paid"]} decimals={assetInfo(t.asset).decimals} />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-4 rounded-panel bg-surface px-7 py-[26px]">
          <h2 className="text-[26px] leading-tight font-extrabold tracking-[-0.03em]">{copy.home.byStatus}</h2>
          <ul className="grid grid-cols-[1fr_auto] gap-x-5 gap-y-3 text-[15px]">
            {order
              .filter((s) => counts.has(s))
              .map((s) => [
                <li key={s}>
                  <StatusPill status={s} />
                </li>,
                <li key={`${s}-n`} className="figures self-center text-right text-[22px] font-extrabold">
                  {counts.get(s)}
                </li>,
              ])}
          </ul>
        </div>
      </section>
      <h2 className="text-title-m font-extrabold">{copy.home.everyStream}</h2>
      <StreamList streams={streams} />
    </>
  );
}
