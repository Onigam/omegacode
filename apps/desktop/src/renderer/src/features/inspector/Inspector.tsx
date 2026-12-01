import { lazy, Suspense } from "react";
import { ShortcutHint } from "@/components/Kbd";
import { SkeletonRows } from "@/components/Skeleton";
import { Tooltip } from "@/components/Tooltip";
import { cn } from "@/lib/cn";
import type { ShortcutId } from "@/lib/keyboard";
import { useGitStore } from "@/state/git-store";
import { useActiveThreadId, useThread } from "@/state/hooks";
import { type InspectorTab, ui, useUiStore } from "@/state/ui-store";
import { ChangesPanel } from "./changes/ChangesPanel";
import { PlanPanel } from "./plan/PlanPanel";

// The terminal emulator is the heaviest dependency; it loads when the tab is first shown.
const TerminalPanel = lazy(() => import("./terminal/TerminalPanel"));

const TABS: readonly { id: InspectorTab; label: string; shortcut: ShortcutId }[] = [
  { id: "changes", label: "Changes", shortcut: "inspector.changes" },
  { id: "terminal", label: "Terminal", shortcut: "inspector.terminal" },
  { id: "plan", label: "Plan", shortcut: "inspector.plan" },
];

function Tabs({ changeCount }: { changeCount: number }) {
  const active = useUiStore((state) => state.inspectorTab);
  return (
    <div
      role="tablist"
      aria-label="Inspector"
      className="drag flex h-titlebar shrink-0 items-center gap-0.5 border-b border-line px-2"
    >
      {TABS.map((tab) => (
        <Tooltip key={tab.id} label={tab.label} shortcut={tab.shortcut}>
          <button
            type="button"
            role="tab"
            aria-selected={tab.id === active}
            onClick={() => ui.set({ inspectorTab: tab.id })}
            className={cn(
              "no-drag flex h-control items-center gap-1.5 rounded-sm px-2 text-base",
              tab.id === active
                ? "bg-selected font-medium text-fg"
                : "text-fg-muted hover:bg-hover hover:text-fg",
            )}
          >
            {tab.label}
            {tab.id === "changes" && changeCount > 0 ? (
              <span className="text-xs text-fg-muted tabular">{changeCount}</span>
            ) : null}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

/** The right-hand panel: Changes, Terminal and Plan for the thread on screen. */
export function Inspector({ width }: { width: number }) {
  const threadId = useActiveThreadId();
  const thread = useThread(threadId);
  const tab = useUiStore((state) => state.inspectorTab);
  const changeCount = useGitStore((state) =>
    threadId === null ? 0 : (state.byThread[threadId]?.status?.files.length ?? 0),
  );

  return (
    <aside
      data-focus-region="inspector"
      aria-label="Inspector"
      style={{ width }}
      className="flex h-full shrink-0 flex-col border-l border-line bg-surface-1"
    >
      <Tabs changeCount={changeCount} />
      {thread ? (
        <div role="tabpanel" aria-label={tab} className="flex min-h-0 flex-1 flex-col">
          {tab === "changes" ? (
            <ChangesPanel threadId={thread.id} cwd={thread.cwd} width={width} />
          ) : null}
          {tab === "terminal" ? (
            <Suspense fallback={<SkeletonRows rows={3} className="p-4" />}>
              <TerminalPanel key={thread.id} threadId={thread.id} />
            </Suspense>
          ) : null}
          {tab === "plan" ? <PlanPanel threadId={thread.id} /> : null}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-fg-muted">
          <p>
            Open a thread to see its changes, terminal and plan. <ShortcutHint id="thread.new" />
          </p>
        </div>
      )}
    </aside>
  );
}
