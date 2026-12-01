import { ArrowDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { copyText } from "@/lib/clipboard";
import { matchesShortcut } from "@/lib/keyboard";
import type { ThreadCache } from "@/state/reducers";
import { createTimelineBuilder } from "@/state/selectors/timeline";
import { TurnView } from "./TurnView";

/** Within this many pixels of the end counts as "at the bottom". */
const PIN_THRESHOLD = 48;

function scrollToEnd(element: HTMLElement | null): void {
  if (element) element.scrollTop = element.scrollHeight;
}

function timelineItems(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("[data-timeline-item]")];
}

/** ↑↓ move between items, →← expand and collapse, ⌘C copies the focused item. */
function handleTimelineKey(event: KeyboardEvent<HTMLDivElement>): void {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.matches("[data-timeline-item]")) return;
  const move = matchesShortcut(event, "timeline.next")
    ? 1
    : matchesShortcut(event, "timeline.previous")
      ? -1
      : 0;
  if (move !== 0) {
    const items = timelineItems(event.currentTarget);
    items[items.indexOf(target) + move]?.focus();
    event.preventDefault();
    return;
  }
  const expanded = target.getAttribute("aria-expanded");
  if (matchesShortcut(event, "timeline.expand") && expanded === "false") {
    target.click();
    event.preventDefault();
  } else if (matchesShortcut(event, "timeline.collapse") && expanded === "true") {
    target.click();
    event.preventDefault();
  } else if (
    matchesShortcut(event, "timeline.copy") &&
    window.getSelection()?.isCollapsed !== false
  ) {
    // With text selected, ⌘C keeps its normal meaning.
    const text = target.dataset.copy;
    if (text) {
      void copyText(text);
      event.preventDefault();
    }
  }
}

interface TimelineProps {
  threadId: string;
  cache: ThreadCache;
  cwd: string | null;
  busy: boolean;
}

/**
 * The scrolling conversation. It follows new content only while the user is at the bottom;
 * once they scroll up it stays put and offers a `Latest` pill instead (docs/design.md §13).
 */
export function Timeline({ threadId, cache, cwd, busy }: TimelineProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [showLatest, setShowLatest] = useState(false);

  // One builder per mounted thread, so unchanged turns keep their model objects.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new builder per thread is the point of the dependency.
  const build = useMemo(() => createTimelineBuilder(), [threadId]);
  const turns = build(cache.items, cache.turns, cache.pendingRequests);

  // Opening a thread starts at its end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the thread changes, not on every render.
  useLayoutEffect(() => {
    pinned.current = true;
    setShowLatest(false);
    scrollToEnd(scroller.current);
  }, [threadId]);

  // Follow growth of the content (streaming text, new rows, images) while pinned.
  useEffect(() => {
    const element = content.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) scrollToEnd(scroller.current);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const lastIndex = turns.length - 1;
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        data-focus-region="timeline"
        className="h-full overflow-y-auto"
        onScroll={(event) => {
          const element = event.currentTarget;
          const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
          pinned.current = distance < PIN_THRESHOLD;
          setShowLatest(!pinned.current);
        }}
      >
        <div
          ref={content}
          role="log"
          aria-label="Conversation"
          // Streaming text is not announced; the live region reports turn ends instead.
          aria-live="off"
          onKeyDown={handleTimelineKey}
          className="mx-auto flex min-w-(--timeline-min-width) max-w-timeline flex-col gap-6 px-gutter pt-6 pb-8"
        >
          {turns.map((model, index) => (
            <TurnView
              key={model.key}
              model={model}
              threadId={threadId}
              cwd={cwd}
              canRetry={index === lastIndex && !busy}
            />
          ))}
        </div>
      </div>
      {showLatest ? (
        <button
          type="button"
          onClick={() => {
            pinned.current = true;
            setShowLatest(false);
            scrollToEnd(scroller.current);
          }}
          className="absolute bottom-3 left-1/2 flex h-control -translate-x-1/2 items-center gap-1.5 rounded-full bg-surface-overlay px-3 text-sm text-fg shadow-popover hover:bg-surface-2"
        >
          <ArrowDown size={14} aria-hidden="true" />
          Latest
        </button>
      ) : null}
    </div>
  );
}
