import type { Thread } from "@omegacode/contracts";
import { ArrowUp, Square } from "lucide-react";
import type { DragEvent } from "react";
import { IconButton } from "@/components/Button";
import { InlineShortcut } from "@/components/Kbd";
import { Tooltip } from "@/components/Tooltip";
import { cn } from "@/lib/cn";
import { useShortcut } from "@/lib/use-shortcut";
import { interruptTurn, sendDraft } from "@/state/actions";
import { composer, EMPTY_DRAFT, isEmptyDraft, useComposerStore } from "@/state/composer-store";
import { effectiveModel, isBusy, useProvider } from "@/state/hooks";
import { ui } from "@/state/ui-store";
import { AttachButton } from "./AttachButton";
import { attachmentFor, pathsFromText } from "./attachments";
import { AttachmentChips } from "./Chips";
import { ComposerInput } from "./ComposerInput";
import { ModelPicker } from "./pickers/ModelPicker";
import { EffortPicker, ModePicker } from "./pickers/ModePicker";

function SendControls({
  threadId,
  busy,
  empty,
}: {
  threadId: string;
  busy: boolean;
  empty: boolean;
}) {
  const stop = (
    <IconButton
      label="Stop"
      shortcut="turn.stop"
      tooltipSide="top"
      onClick={() => void interruptTurn(threadId)}
      className={cn(busy && empty && "bg-surface-3 text-fg hover:bg-surface-3")}
    >
      <Square size={12} aria-hidden="true" fill="currentColor" />
    </IconButton>
  );
  if (busy && empty) return stop;
  return (
    <>
      {busy ? stop : null}
      {busy ? (
        <button
          type="button"
          onClick={() => void sendDraft(threadId)}
          className="flex h-control items-center rounded-sm bg-accent px-2.5 text-base font-medium text-fg-on-accent hover:bg-accent-hover active:bg-accent-pressed"
        >
          Queue
          <InlineShortcut id="composer.send" />
        </button>
      ) : (
        <Tooltip label="Send" shortcut="composer.send" side="top">
          <button
            type="button"
            aria-label="Send"
            disabled={empty}
            onClick={() => void sendDraft(threadId)}
            className="flex size-control items-center justify-center rounded-sm bg-accent text-fg-on-accent hover:bg-accent-hover active:bg-accent-pressed disabled:bg-surface-2 disabled:text-fg-disabled"
          >
            <ArrowUp size={16} aria-hidden="true" />
          </button>
        </Tooltip>
      )}
    </>
  );
}

/** Reads paths out of a drop. Files dragged from Finder carry no path the page may read. */
function attachDropped(event: DragEvent, threadId: string): void {
  const text =
    event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
  const paths = pathsFromText(text);
  if (paths) {
    composer.addAttachments(threadId, paths.map(attachmentFor));
  } else if (event.dataTransfer.files.length > 0) {
    ui.notify(
      "A dropped file's location can't be read yet. Paste its path into the composer instead.",
    );
  }
}

/**
 * The composer card (docs/design.md §7): attachments, the message field, then the pickers
 * and the send control. Its pickers write straight to the thread through `threads.update`.
 */
export function Composer({ thread }: { thread: Thread }) {
  const busy = isBusy(thread);
  const draft = useComposerStore((state) => state.drafts[thread.id] ?? EMPTY_DRAFT);
  const provider = useProvider(thread.provider);
  const supportsEffort = effectiveModel(thread, provider)?.supportsEffort ?? false;

  useShortcut("turn.stop", () => void interruptTurn(thread.id), busy);
  useShortcut("composer.model", () => ui.set({ composerMenu: "model" }));
  useShortcut("composer.effort", () => ui.set({ composerMenu: "effort" }), supportsEffort);
  useShortcut("composer.attach", () => ui.set({ composerMenu: "attach" }));

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target for files; every action inside has its own control.
    <div
      className="rounded-xl border border-line bg-surface-overlay shadow-raised focus-within:outline-2 focus-within:outline-focus focus-within:-outline-offset-1"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        attachDropped(event, thread.id);
      }}
    >
      <AttachmentChips threadId={thread.id} attachments={draft.attachments} />
      <ComposerInput thread={thread} busy={busy} />
      <div className="flex items-center gap-1 px-2 pb-2">
        <AttachButton thread={thread} />
        <ModelPicker thread={thread} />
        <ModePicker thread={thread} />
        {supportsEffort ? <EffortPicker thread={thread} /> : null}
        <span className="min-w-0 flex-1" />
        <SendControls threadId={thread.id} busy={busy} empty={isEmptyDraft(draft)} />
      </div>
    </div>
  );
}
