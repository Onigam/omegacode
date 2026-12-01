import { Ellipsis } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/Menu";
import { StatusGlyph } from "@/components/StatusGlyph";
import { cn } from "@/lib/cn";
import { openThread, removeThread, updateThread } from "@/state/actions";
import type { SidebarThreadRow } from "@/state/selectors/sidebar";

function RenameField({ title, onDone }: { title: string; onDone: (next: string | null) => void }) {
  const [value, setValue] = useState(title);
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: the user just chose Rename; typing must go here.
      autoFocus
      value={value}
      aria-label="Thread title"
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={() => onDone(null)}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") onDone(value.trim() === "" ? null : value.trim());
        else if (event.key === "Escape") onDone(null);
      }}
      className="h-5 min-w-0 flex-1 rounded-xs border border-line-control bg-surface-overlay px-1 text-base text-fg"
    />
  );
}

interface ThreadRowProps {
  row: SidebarThreadRow;
  active: boolean;
  /** The row that Tab lands on; the rest are reached with the arrow keys. */
  tabStop: boolean;
}

/** One thread: 16px status slot, title, then the time or the state that replaces it. */
export function ThreadRow({ row, active, tabStop }: ThreadRowProps) {
  const { thread, glyph } = row;
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  /** Rename was chosen: start it once the menu has closed and let go of focus. */
  const renameAfterClose = useRef(false);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      void openThread(thread.id);
    }
  };

  return (
    <div
      role="treeitem"
      aria-level={2}
      aria-selected={active}
      aria-label={row.accessibleName}
      tabIndex={tabStop ? 0 : -1}
      data-thread-id={thread.id}
      onClick={() => void openThread(thread.id)}
      onKeyDown={onKeyDown}
      className={cn(
        "focus-inset group flex h-row items-center gap-1.5 rounded-sm pr-1 pl-2 text-base",
        active ? "bg-selected" : "hover:bg-hover",
      )}
    >
      <StatusGlyph glyph={glyph} />
      {renaming ? (
        <RenameField
          title={thread.title}
          onDone={(next) => {
            setRenaming(false);
            if (next !== null && next !== thread.title)
              void updateThread({ threadId: thread.id, title: next });
          }}
        />
      ) : (
        <span
          className={cn("min-w-0 flex-1 truncate text-fg", glyph === "unread" && "font-semibold")}
        >
          {thread.title}
        </span>
      )}
      {row.timeLabel !== "" && !renaming ? (
        <span
          className={cn(
            "shrink-0 text-xs tabular group-focus-within:hidden group-hover:hidden",
            row.timeTone === "warning"
              ? "text-warning"
              : row.timeTone === "danger"
                ? "text-danger"
                : "text-fg-muted",
          )}
        >
          {row.timeLabel}
        </span>
      ) : null}
      <Menu onOpenChange={(open) => !open && setConfirmingDelete(false)}>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for ${thread.title}`}
            onClick={(event) => event.stopPropagation()}
            className="hidden size-5 shrink-0 items-center justify-center rounded-xs text-fg-muted hover:bg-hover hover:text-fg group-focus-within:flex group-hover:flex aria-expanded:flex"
          >
            <Ellipsis size={14} aria-hidden="true" />
          </button>
        </MenuTrigger>
        <MenuContent
          align="start"
          onClick={(event) => event.stopPropagation()}
          onCloseAutoFocus={(event) => {
            if (!renameAfterClose.current) return;
            // The menu traps focus until it is gone, so the rename field can only take focus
            // now; and focus must not go back to the button that opened the menu.
            renameAfterClose.current = false;
            event.preventDefault();
            setRenaming(true);
          }}
        >
          <MenuItem
            onSelect={() => {
              renameAfterClose.current = true;
            }}
          >
            Rename
          </MenuItem>
          <MenuItem
            danger
            onSelect={(event) => {
              if (confirmingDelete) {
                void removeThread(thread.id);
                return;
              }
              // First click asks; the menu stays open for the second.
              event.preventDefault();
              setConfirmingDelete(true);
            }}
          >
            {confirmingDelete ? "Delete thread for good" : "Delete"}
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}
