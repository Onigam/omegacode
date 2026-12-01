import { StatusGlyph } from "@/components/StatusGlyph";
import { cn } from "@/lib/cn";
import type { AttentionFilter, SidebarCounts, ThreadGlyph } from "@/state/selectors/sidebar";
import { ui, useUiStore } from "@/state/ui-store";

const CHIPS: readonly {
  id: AttentionFilter;
  label: string;
  glyph: ThreadGlyph;
  count: keyof SidebarCounts;
}[] = [
  { id: "needs_you", label: "Needs you", glyph: "approval", count: "needsYou" },
  { id: "running", label: "Running", glyph: "running", count: "running" },
  { id: "unread", label: "Unread", glyph: "unread", count: "unread" },
];

/**
 * Always present: how many threads need the user, are running, or finished unread. Each chip
 * filters the list; a zero is inert. Labels drop when the sidebar is narrow.
 */
export function AttentionStrip({ counts, compact }: { counts: SidebarCounts; compact: boolean }) {
  const active = useUiStore((state) => state.sidebarChip);
  return (
    <div
      className="flex h-row shrink-0 items-center gap-0.5 px-2"
      role="toolbar"
      aria-label="Filter by state"
    >
      {CHIPS.map((chip) => {
        const count = counts[chip.count];
        const pressed = active === chip.id;
        return (
          <button
            key={chip.id}
            type="button"
            aria-pressed={pressed}
            aria-label={`${chip.label}: ${count}`}
            disabled={count === 0 && !pressed}
            onClick={() => ui.set({ sidebarChip: pressed ? null : chip.id })}
            className={cn(
              "no-drag flex h-6 shrink-0 items-center gap-1 rounded-sm pr-1.5 pl-0.5 text-xs whitespace-nowrap tabular",
              "text-fg-muted hover:bg-hover hover:text-fg aria-pressed:bg-selected aria-pressed:text-fg",
              "disabled:pointer-events-none disabled:text-fg-disabled",
            )}
          >
            <span className="-mr-0.5">
              <StatusGlyph glyph={chip.glyph} inert={count === 0} />
            </span>
            {compact ? null : <span>{chip.label}</span>}
            <span className="font-medium">{count}</span>
          </button>
        );
      })}
    </div>
  );
}
