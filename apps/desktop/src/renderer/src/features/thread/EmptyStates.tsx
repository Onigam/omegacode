import type { ProviderInfo, Thread } from "@omegacode/contracts";
import type { DragEvent, ReactNode } from "react";
import { Button } from "@/components/Button";
import { pathsFromText } from "@/features/composer/attachments";
import { focusComposer } from "@/lib/focus";
import { addProject, newThread, openFolder, refreshProviders, updateThread } from "@/state/actions";
import { composer } from "@/state/composer-store";
import { useEngineStore } from "@/state/engine-store";
import { useGitStore } from "@/state/git-store";
import { useProject } from "@/state/hooks";
import { ui } from "@/state/ui-store";
import { InlineCard } from "./TurnEnd";

function Centered({
  title,
  body,
  children,
}: {
  title: string;
  body?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-gutter pb-16 text-center">
      <h2 className="text-xl font-semibold text-fg">{title}</h2>
      {body ? <p className="mt-2 max-w-md text-md text-fg-muted">{body}</p> : null}
      {children ? <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div> : null}
    </div>
  );
}

/** Adds a dropped folder as a project, when the drop says where the folder is. */
function openDropped(event: DragEvent): void {
  event.preventDefault();
  const text =
    event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
  const [path] = pathsFromText(text.replace(/\/+$/gm, "")) ?? [];
  if (path) void addProject(path);
  // Folders dragged from Finder arrive as file handles whose location the page cannot read.
  else ui.notify("A dropped folder's location can't be read yet. Use Open folder… instead.");
}

/** No project yet (docs/design.md §11). A folder can also be opened with ⌘O. */
export function NoProject() {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the button inside is the accessible way to open a folder.
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(event) => event.preventDefault()}
      onDrop={openDropped}
    >
      <Centered
        title="Open a folder to start"
        body="Omega Code runs your coding agent in a local folder. The app itself uploads nothing."
      >
        <Button variant="primary" shortcut="project.open" onClick={() => void openFolder()}>
          Open folder…
        </Button>
      </Centered>
    </div>
  );
}

/** No agent CLI could be found at all. */
export function NoProvider() {
  return (
    <Centered
      title="No coding agent found"
      body="Install Claude Code or Codex on this Mac, then detect again."
    >
      <Button variant="primary" onClick={() => void refreshProviders()}>
        Detect again
      </Button>
      <Button onClick={() => ui.openSettings("providers")}>Choose binary…</Button>
    </Centered>
  );
}

/** Projects exist but no thread is open (the last one was deleted). */
export function NoThread() {
  return (
    <Centered title="No thread open">
      <Button variant="primary" shortcut="thread.new" onClick={() => void newThread()}>
        New thread
      </Button>
    </Centered>
  );
}

interface Starter {
  label: string;
  /** Runs in addition to filling the composer. */
  before?: (threadId: string) => void;
}

const STARTERS: readonly Starter[] = [
  { label: "Explain how this codebase is organised" },
  { label: "Find and fix a failing test" },
  {
    label: "Plan a change before writing code",
    before: (threadId) => void updateThread({ threadId, permissionMode: "plan" }),
  },
];
const REVIEW_STARTER: Starter = { label: "Review my uncommitted changes" };

/** An empty thread: a prompt and starters that fill the composer without sending. */
export function EmptyThread({ thread }: { thread: Thread }) {
  const project = useProject(thread.projectId);
  const dirty = useGitStore((state) => (state.byThread[thread.id]?.status?.files.length ?? 0) > 0);
  const starters = dirty ? [STARTERS[0], STARTERS[1], REVIEW_STARTER, STARTERS[2]] : STARTERS;

  return (
    <Centered title={`What should change in ${project?.name ?? "this project"}?`}>
      {starters.map((starter) =>
        starter ? (
          <button
            key={starter.label}
            type="button"
            onClick={() => {
              starter.before?.(thread.id);
              composer.setText(thread.id, starter.label);
              focusComposer();
            }}
            className="h-control rounded-full border border-line bg-surface-overlay px-3 text-base text-fg-muted hover:bg-surface-2 hover:text-fg"
          >
            {starter.label}
          </button>
        ) : null,
      )}
    </Centered>
  );
}

/**
 * Shown above the composer when the thread's agent cannot run: the binary is missing, or the
 * CLI is signed out. Auth cards are informational, not errors.
 */
export function ProviderNotice({ provider }: { provider: ProviderInfo | null }) {
  const configuredPath = useEngineStore((state) =>
    provider ? (state.settings.providers[provider.id]?.binaryPath ?? null) : null,
  );
  if (!provider) return null;
  if (!provider.available) {
    return (
      <div className="mb-2">
        <InlineCard
          tone="danger"
          title={`${provider.label} not found`}
          actions={
            <Button onClick={() => ui.openSettings("providers")}>Open Providers settings</Button>
          }
        >
          {configuredPath ? (
            <>
              at <code className="font-mono text-fg">{configuredPath}</code>
            </>
          ) : (
            provider.problem
          )}
        </InlineCard>
      </div>
    );
  }
  if (provider.auth !== "signed_out") return null;
  return (
    <div className="mb-2">
      <InlineCard
        tone="info"
        title={`${provider.label} isn't signed in`}
        actions={
          <>
            <Button onClick={() => ui.showInspectorTab("terminal")}>Open Terminal</Button>
            <Button onClick={() => void refreshProviders()}>Try again</Button>
          </>
        }
      >
        Run <code className="font-mono text-fg">claude auth login</code> in a terminal, then try
        again.
      </InlineCard>
    </div>
  );
}
