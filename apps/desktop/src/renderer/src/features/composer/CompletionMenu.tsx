import { FileText, Slash } from "lucide-react";
import { POPOVER_SURFACE } from "@/components/Menu";
import { cn } from "@/lib/cn";
import { splitPath } from "@/lib/format";

export interface CompletionItem {
  id: string;
  kind: "file" | "command";
  /** A path, or a command name without its slash. */
  value: string;
  description?: string;
}

interface CompletionMenuProps {
  listId: string;
  label: string;
  items: readonly CompletionItem[];
  activeIndex: number;
  onPick: (item: CompletionItem) => void;
  onHover: (index: number) => void;
}

/** The list that opens above the composer for `@` mentions and `/` commands. */
export function CompletionMenu({
  listId,
  label,
  items,
  activeIndex,
  onPick,
  onHover,
}: CompletionMenuProps) {
  return (
    <div
      id={listId}
      role="listbox"
      aria-label={label}
      className={cn(
        POPOVER_SURFACE,
        "absolute bottom-full left-0 mb-2 max-h-64 w-popover overflow-y-auto p-1",
      )}
      // Keep focus in the textarea while the mouse picks an item.
      onMouseDown={(event) => event.preventDefault()}
    >
      {items.length === 0 ? (
        <p className="px-2 py-1.5 text-sm text-fg-subtle">No matches.</p>
      ) : (
        items.map((item, index) => {
          const { directory, name } = splitPath(item.value);
          return (
            <div
              key={item.id}
              id={`${listId}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === activeIndex}
              onClick={() => onPick(item)}
              onKeyDown={() => {}}
              onMouseMove={() => onHover(index)}
              className="flex h-row items-center gap-2 rounded-sm px-2 text-base aria-selected:bg-hover"
            >
              {item.kind === "file" ? (
                <FileText size={14} aria-hidden="true" className="shrink-0 text-fg-subtle" />
              ) : (
                <Slash size={14} aria-hidden="true" className="shrink-0 text-fg-subtle" />
              )}
              {item.kind === "file" ? (
                <span className="min-w-0 truncate font-mono text-sm">
                  <span className="text-fg-muted">{directory}</span>
                  <span className="text-fg">{name}</span>
                </span>
              ) : (
                <>
                  <span className="shrink-0 font-mono text-sm text-fg">{item.value}</span>
                  <span className="min-w-0 truncate text-sm text-fg-muted">{item.description}</span>
                </>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
