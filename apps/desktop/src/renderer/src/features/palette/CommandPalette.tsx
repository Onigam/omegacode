import * as Dialog from "@radix-ui/react-dialog";
import { Command, defaultFilter } from "cmdk";
import { type ReactNode, useState } from "react";
import { Kbd } from "@/components/Kbd";
import { StatusGlyph } from "@/components/StatusGlyph";
import { MODES } from "@/features/composer/modes";
import { type ShortcutId, shortcutHint } from "@/lib/keyboard";
import { newThread, openFolder, openThread, updateThread } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { useActiveThreadId, useThread } from "@/state/hooks";
import { allThreadIdsInOrder, threadGlyph } from "@/state/selectors/sidebar";
import { ui, useUiStore } from "@/state/ui-store";

type Page = "root" | "model" | "mode";

const GROUP =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-fg-subtle";

interface RowProps {
  value: string;
  onSelect: () => void;
  shortcut?: ShortcutId;
  leading?: ReactNode;
  detail?: string;
  /** Keeps the palette open (the action opens a second page). */
  stay?: boolean;
  children: ReactNode;
}

function Row({ value, onSelect, shortcut, leading, detail, stay, children }: RowProps) {
  return (
    <Command.Item
      value={value}
      onSelect={() => {
        if (!stay) ui.set({ dialog: null });
        onSelect();
      }}
      className="flex h-8 items-center gap-2 rounded-sm px-2 text-base text-fg data-[selected=true]:bg-hover"
    >
      {leading}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {detail ? <span className="shrink-0 truncate text-sm text-fg-subtle">{detail}</span> : null}
      {shortcut ? <Kbd>{shortcutHint(shortcut)}</Kbd> : null}
    </Command.Item>
  );
}

function ThreadRows({ ids, heading }: { ids: readonly string[]; heading: string }) {
  const threads = useEngineStore((state) => state.threads);
  const projects = useEngineStore((state) => state.projects);
  const activeId = useActiveThreadId();
  if (ids.length === 0) return null;
  return (
    <Command.Group heading={heading} className={GROUP}>
      {ids.map((id) => {
        const thread = threads[id];
        if (!thread) return null;
        return (
          <Row
            key={id}
            value={`${heading} ${thread.title} ${id}`}
            onSelect={() => void openThread(id)}
            leading={<StatusGlyph glyph={threadGlyph(thread, id === activeId)} />}
            detail={projects[thread.projectId]?.name ?? ""}
          >
            {thread.title}
          </Row>
        );
      })}
    </Command.Group>
  );
}

function RootPage({ search, goTo }: { search: string; goTo: (page: Page) => void }) {
  const threads = useEngineStore((state) => state.threads);
  const projects = useEngineStore((state) => state.projects);
  const activeId = useActiveThreadId();
  const hasThread = activeId !== null;
  const actionsOnly = search.startsWith(">");

  const ordered = allThreadIdsInOrder(projects, threads);
  const needsYou = ordered.filter((id) => {
    const thread = threads[id];
    return thread
      ? ["approval", "error", "unread"].includes(threadGlyph(thread, id === activeId))
      : false;
  });
  const searching = search.trim() !== "";
  const recent = [...ordered].sort(
    (a, b) => (threads[b]?.updatedAt ?? 0) - (threads[a]?.updatedAt ?? 0),
  );
  // With nothing typed: the five most recent that are not already listed above, and no
  // projects. While searching: everything.
  const listed = searching ? recent : recent.filter((id) => !needsYou.includes(id)).slice(0, 5);

  return (
    <>
      {actionsOnly ? null : (
        <>
          <ThreadRows ids={needsYou} heading="Needs you" />
          <ThreadRows ids={listed} heading="Threads" />
          {searching ? (
            <Command.Group heading="Projects" className={GROUP}>
              {Object.values(projects).map((project) => (
                <Row
                  key={project.id}
                  value={`Project ${project.name} ${project.id}`}
                  onSelect={() => void newThread(project.id)}
                  detail="New thread here"
                >
                  {project.name}
                </Row>
              ))}
            </Command.Group>
          ) : null}
        </>
      )}
      <Command.Group heading="Actions" className={GROUP}>
        <Row value="New thread" shortcut="thread.new" onSelect={() => void newThread()}>
          New thread
        </Row>
        <Row value="Open folder" shortcut="project.open" onSelect={() => void openFolder()}>
          Open folder…
        </Row>
        <Row value="Toggle sidebar" shortcut="sidebar.toggle" onSelect={ui.toggleSidebar}>
          Toggle sidebar
        </Row>
        <Row
          value="Toggle inspector"
          shortcut="inspector.toggle"
          onSelect={() => ui.set({ inspectorOpen: !useUiStore.getState().inspectorOpen })}
        >
          Toggle inspector
        </Row>
        <Row
          value="Show changes"
          shortcut="inspector.changes"
          onSelect={() => ui.showInspectorTab("changes")}
        >
          Show changes
        </Row>
        <Row
          value="Open terminal"
          shortcut="inspector.terminal"
          onSelect={() => ui.showInspectorTab("terminal")}
        >
          Open terminal
        </Row>
        <Row
          value="Show plan"
          shortcut="inspector.plan"
          onSelect={() => ui.showInspectorTab("plan")}
        >
          Show plan
        </Row>
        {hasThread ? (
          <>
            <Row value="Change model" shortcut="composer.model" stay onSelect={() => goTo("model")}>
              Change model…
            </Row>
            <Row
              value="Change mode"
              shortcut="composer.cycleMode"
              stay
              onSelect={() => goTo("mode")}
            >
              Change mode…
            </Row>
          </>
        ) : null}
        <Row value="Settings" shortcut="settings.open" onSelect={() => ui.openSettings()}>
          Settings
        </Row>
      </Command.Group>
    </>
  );
}

function ModelPage() {
  const thread = useThread(useActiveThreadId());
  const provider = useEngineStore((state) =>
    state.providers.find((item) => item.id === thread?.provider),
  );
  if (!thread || !provider) return null;
  return (
    <Command.Group heading={`Model · ${provider.label}`} className={GROUP}>
      {provider.models.map((model) => (
        <Row
          key={model.id}
          value={model.label}
          detail={model.description ?? ""}
          onSelect={() => void updateThread({ threadId: thread.id, model: model.id })}
        >
          {model.label}
        </Row>
      ))}
    </Command.Group>
  );
}

function ModePage() {
  const thread = useThread(useActiveThreadId());
  if (!thread) return null;
  return (
    <Command.Group heading="Permission mode" className={GROUP}>
      {MODES.map((mode) => (
        <Row
          key={mode.id}
          value={mode.label}
          detail={mode.description}
          onSelect={() => void updateThread({ threadId: thread.id, permissionMode: mode.id })}
        >
          {mode.label}
        </Row>
      ))}
    </Command.Group>
  );
}

/** ⌘K: jump to a thread or run an action (docs/design.md §9). */
export function CommandPalette() {
  const open = useUiStore((state) => state.dialog === "palette");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<Page>("root");

  const goTo = (next: Page) => {
    setPage(next);
    setSearch("");
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        ui.set({ dialog: next ? "palette" : null });
        if (!next) goTo("root");
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-(--z-palette) animate-fade-in bg-scrim" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-24 left-1/2 z-(--z-palette) w-palette animate-dialog-in max-w-[calc(100vw-48px)] -translate-x-1/2 overflow-hidden rounded-lg bg-surface-overlay shadow-dialog outline-none"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Command
            label="Command palette"
            // `>` limits the list to actions; it is not part of what is searched for.
            filter={(value, query, keywords) =>
              defaultFilter(value, query.replace(/^>\s*/, ""), keywords)
            }
            onKeyDown={(event) => {
              if (event.key === "Backspace" && search === "" && page !== "root") {
                event.preventDefault();
                goTo("root");
              }
            }}
          >
            <Command.Input
              value={search}
              onValueChange={setSearch}
              placeholder={
                page === "root" ? "Search threads and actions — > for actions only" : "Choose…"
              }
              className="h-11 w-full border-b border-line-subtle bg-transparent px-4 text-md text-fg outline-none focus-visible:outline-none"
            />
            <Command.List className="max-h-[min(520px,calc(100vh-200px))] overflow-y-auto p-1.5">
              <Command.Empty className="px-2 py-3 text-sm text-fg-subtle">
                No matches.
              </Command.Empty>
              {page === "root" ? <RootPage search={search} goTo={goTo} /> : null}
              {page === "model" ? <ModelPage /> : null}
              {page === "mode" ? <ModePage /> : null}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
