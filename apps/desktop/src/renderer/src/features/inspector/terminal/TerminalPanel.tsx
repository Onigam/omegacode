import { Plus, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { IconButton } from "@/components/Button";
import { cn } from "@/lib/cn";
import { matchesShortcut } from "@/lib/keyboard";
import {
  activateTerminal,
  attachTerminal,
  closeTerminal,
  cycleTerminal,
  fitTerminal,
  openTerminal,
  useTerminalStore,
} from "./sessions";

/**
 * PTY tabs in the thread's folder. The first tab is created when the panel opens. Commands
 * the agent runs never appear here: this is the user's own shell.
 */
export default function TerminalPanel({ threadId }: { threadId: string }) {
  const tabs = useTerminalStore((state) => state.byThread[threadId]?.tabs);
  const activeId = useTerminalStore((state) => state.byThread[threadId]?.activeId ?? null);
  const container = useRef<HTMLDivElement>(null);
  const hasTabs = (tabs?.length ?? 0) > 0;

  useEffect(() => {
    if (!hasTabs) void openTerminal(threadId);
  }, [threadId, hasTabs]);

  useEffect(() => {
    const element = container.current;
    if (!element || activeId === null) return;
    attachTerminal(activeId, element);
    const observer = new ResizeObserver(() => fitTerminal(activeId));
    observer.observe(element);
    return () => observer.disconnect();
  }, [activeId]);

  // Capture phase: these must win over the emulator, which sees every key first.
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (matchesShortcut(event, "terminal.newTab")) void openTerminal(threadId);
    else if (matchesShortcut(event, "terminal.closeTab") && activeId !== null)
      void closeTerminal(activeId);
    else if (matchesShortcut(event, "terminal.nextTab")) cycleTerminal(threadId, 1);
    else if (matchesShortcut(event, "terminal.previousTab")) cycleTerminal(threadId, -1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDownCapture={onKeyDownCapture}>
      <div
        className="flex h-9 shrink-0 items-center gap-1 border-b border-line-subtle px-1.5"
        role="tablist"
        aria-label="Terminals"
      >
        {tabs?.map((tab) => (
          <div
            key={tab.id}
            className={cn(
              "group flex h-6 items-center rounded-sm pr-0.5 pl-2 text-sm",
              tab.id === activeId ? "bg-selected text-fg" : "text-fg-muted hover:bg-hover",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === activeId}
              onClick={() => activateTerminal(threadId, tab.id)}
              className="max-w-32 truncate"
            >
              {tab.title}
              {tab.exited ? " (exited)" : ""}
            </button>
            <button
              type="button"
              aria-label={`Close ${tab.title}`}
              onClick={() => void closeTerminal(tab.id)}
              className="ml-1 flex size-4 items-center justify-center rounded-xs text-fg-subtle hover:bg-hover hover:text-fg"
            >
              <X size={10} aria-hidden="true" />
            </button>
          </div>
        ))}
        <IconButton
          label="New terminal"
          shortcut="terminal.newTab"
          size="sm"
          onClick={() => void openTerminal(threadId)}
        >
          <Plus size={14} aria-hidden="true" />
        </IconButton>
      </div>
      <div
        ref={container}
        className="selectable min-h-0 flex-1 overflow-hidden bg-surface-1 py-2 pl-3"
      />
    </div>
  );
}
