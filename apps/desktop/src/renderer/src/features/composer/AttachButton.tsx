import type { Thread } from "@omegacode/contracts";
import * as Popover from "@radix-ui/react-popover";
import { FileText, Plus } from "lucide-react";
import { useState } from "react";
import { IconButton } from "@/components/Button";
import { POPOVER_SURFACE } from "@/components/Menu";
import { cn } from "@/lib/cn";
import { focusComposer } from "@/lib/focus";
import { joinPath, splitPath } from "@/lib/format";
import { composer } from "@/state/composer-store";
import { ui, useUiStore } from "@/state/ui-store";
import { attachmentFor } from "./attachments";
import { useFileSearch } from "./useFileSearch";

/**
 * `+`: attach a file from the project by name. Files from elsewhere are attached by pasting
 * their path or dropping them on the composer.
 */
export function AttachButton({ thread }: { thread: Thread }) {
  const open = useUiStore((state) => state.composerMenu === "attach");
  const [query, setQuery] = useState("");
  const files = useFileSearch(thread.id, open ? query : null, 12);

  const attach = (path: string) => {
    composer.addAttachments(thread.id, [attachmentFor(joinPath(thread.cwd, path))]);
    ui.set({ composerMenu: null });
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setQuery("");
        ui.set({ composerMenu: next ? "attach" : null });
      }}
    >
      <Popover.Trigger asChild>
        <IconButton label="Attach" shortcut="composer.attach" size="sm" tooltipSide="top">
          <Plus size={16} aria-hidden="true" />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className={cn(POPOVER_SURFACE, "w-80")}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusComposer();
          }}
        >
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              const first = files?.[0];
              if (event.key === "Enter" && first) attach(first);
            }}
            aria-label="Find a project file to attach"
            placeholder="Attach a project file"
            className="h-9 w-full border-b border-line-subtle bg-transparent px-3 text-base text-fg outline-none focus-visible:outline-none"
          />
          <ul className="max-h-56 overflow-y-auto p-1">
            {files?.length === 0 ? (
              <li className="px-2 py-1.5 text-sm text-fg-subtle">No matches.</li>
            ) : null}
            {files?.map((path) => {
              const { directory, name } = splitPath(path);
              return (
                <li key={path}>
                  <button
                    type="button"
                    onClick={() => attach(path)}
                    className="focus-inset flex h-row w-full items-center gap-2 rounded-sm px-2 text-left hover:bg-hover"
                  >
                    <FileText size={14} aria-hidden="true" className="shrink-0 text-fg-subtle" />
                    <span className="min-w-0 truncate font-mono text-sm">
                      <span className="text-fg-muted">{directory}</span>
                      {name}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-line-subtle px-3 py-2 text-xs text-fg-muted">
            For files outside the project, paste a path or drop them on the composer.
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
