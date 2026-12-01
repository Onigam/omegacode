import type { Thread } from "@omegacode/contracts";
import { memo } from "react";
import { Button } from "@/components/Button";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SkeletonRows } from "@/components/Skeleton";
import { ApprovalBar } from "@/features/approvals/ApprovalBar";
import { QueuedChip } from "@/features/composer/Chips";
import { Composer } from "@/features/composer/Composer";
import { useComposerStore } from "@/state/composer-store";
import { useEngineStore } from "@/state/engine-store";
import { isBusy, useActiveThreadId, useProvider, useThread, useThreadCache } from "@/state/hooks";
import { EmptyThread, NoProject, NoProvider, NoThread, ProviderNotice } from "./EmptyStates";
import { ThreadHeader } from "./ThreadHeader";
import { Timeline } from "./Timeline";

/**
 * The docked stack under the timeline: approval bar, queued message, composer. Memoised so
 * that streaming deltas, which re-render the timeline, leave the composer alone.
 */
const Dock = memo(function Dock({ thread }: { thread: Thread }) {
  const requests = useEngineStore((state) => state.caches[thread.id]?.pendingRequests);
  const queued = useComposerStore((state) => state.queued[thread.id]);
  const provider = useProvider(thread.provider);
  return (
    <div className="mx-auto w-full min-w-(--timeline-min-width) max-w-timeline shrink-0 px-gutter pb-4">
      <ProviderNotice provider={provider} />
      <ApprovalBar thread={thread} requests={requests ?? []} />
      {queued ? <QueuedChip threadId={thread.id} queued={queued} /> : null}
      <Composer thread={thread} />
    </div>
  );
});

function ThreadBody({ thread }: { thread: Thread }) {
  const cache = useThreadCache(thread.id);
  const anyProvider = useEngineStore((state) =>
    state.providers.some((provider) => provider.available),
  );

  if (!cache || cache.status === "loading") {
    return (
      <div className="mx-auto w-full max-w-timeline flex-1 px-gutter pt-6">
        <SkeletonRows rows={5} />
      </div>
    );
  }
  const empty = cache.items.length === 0 && cache.turns.length === 0;
  if (empty && !anyProvider) return <NoProvider />;
  return (
    <>
      {empty ? (
        <EmptyThread thread={thread} />
      ) : (
        <Timeline threadId={thread.id} cache={cache} cwd={thread.cwd} busy={isBusy(thread)} />
      )}
      <Dock thread={thread} />
    </>
  );
}

function Blank() {
  const hasProjects = useEngineStore((state) => Object.keys(state.projects).length > 0);
  const anyProvider = useEngineStore((state) =>
    state.providers.some((provider) => provider.available),
  );
  if (!anyProvider) return <NoProvider />;
  return hasProjects ? <NoThread /> : <NoProject />;
}

/** The centre column: title row, then the conversation and composer, or an empty state. */
export function ThreadView({ sidebarHidden }: { sidebarHidden: boolean }) {
  const threadId = useActiveThreadId();
  const thread = useThread(threadId);

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-surface-0">
      <ThreadHeader sidebarHidden={sidebarHidden} thread={thread} />
      <ErrorBoundary
        resetKey={threadId}
        fallback={(error, reset) => (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-gutter text-center">
            <p className="text-md font-semibold text-fg">This thread could not be shown.</p>
            <p className="selectable max-w-md font-mono text-code text-fg-muted">{error.message}</p>
            <Button onClick={reset}>Try again</Button>
          </div>
        )}
      >
        {thread ? <ThreadBody key={thread.id} thread={thread} /> : <Blank />}
      </ErrorBoundary>
    </main>
  );
}
