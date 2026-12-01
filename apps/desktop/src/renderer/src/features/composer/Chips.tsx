import type { Attachment } from "@omegacode/contracts";
import { File, Image, X } from "lucide-react";
import { focusComposer } from "@/lib/focus";
import { composer, type Draft } from "@/state/composer-store";

/** Attached files above the text: images as 48px tiles, other files as name chips. */
export function AttachmentChips({
  threadId,
  attachments,
}: {
  threadId: string;
  attachments: readonly Attachment[];
}) {
  if (attachments.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5 px-3 pt-3" aria-label="Attachments">
      {attachments.map((attachment) => (
        <li
          key={attachment.path}
          title={attachment.path}
          className={
            attachment.kind === "image"
              ? "relative flex size-12 flex-col items-center justify-center gap-0.5 rounded-md bg-surface-2 text-fg-muted"
              : "flex h-6 items-center gap-1.5 rounded-sm bg-surface-2 pr-0.5 pl-2 text-sm text-fg"
          }
        >
          {attachment.kind === "image" ? (
            <>
              {/* The file is referenced by path, never read by the app, so there is no preview. */}
              <Image size={16} aria-hidden="true" />
              <span className="w-full truncate px-1 text-center text-2xs">{attachment.name}</span>
            </>
          ) : (
            <>
              <File size={12} aria-hidden="true" className="text-fg-subtle" />
              <span className="max-w-48 truncate">{attachment.name}</span>
            </>
          )}
          <button
            type="button"
            aria-label={`Remove ${attachment.name}`}
            onClick={() => composer.removeAttachment(threadId, attachment.path)}
            className={
              attachment.kind === "image"
                ? "absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-surface-3 text-fg-muted hover:text-fg"
                : "flex size-5 items-center justify-center rounded-xs text-fg-subtle hover:bg-hover hover:text-fg"
            }
          >
            <X size={10} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function preview(draft: Draft): string {
  const line = draft.text.trim().replace(/\s+/g, " ");
  if (line === "") return `${draft.attachments.length} attached`;
  return line.length > 64 ? `${line.slice(0, 63)}…` : line;
}

/** The one queued follow-up (docs/design.md §7): shown above the composer until it is sent. */
export function QueuedChip({ threadId, queued }: { threadId: string; queued: Draft }) {
  return (
    <div className="mb-2 rounded-lg border border-line bg-surface-1 px-3 py-2">
      <div className="flex items-center gap-2 text-sm">
        <span className="shrink-0 font-medium text-fg">Queued</span>
        <span className="min-w-0 flex-1 truncate text-fg-muted">· “{preview(queued)}”</span>
        <button
          type="button"
          onClick={() => {
            composer.unqueueToDraft(threadId);
            focusComposer();
          }}
          className="shrink-0 rounded-xs px-1 text-accent-fg hover:underline"
        >
          Edit
        </button>
        <button
          type="button"
          aria-label="Remove queued message"
          onClick={() => composer.takeQueued(threadId)}
          className="flex size-5 shrink-0 items-center justify-center rounded-xs text-fg-subtle hover:bg-hover hover:text-fg"
        >
          <X size={12} aria-hidden="true" />
        </button>
      </div>
      <p className="mt-0.5 text-xs text-fg-subtle">Sends when this turn ends.</p>
    </div>
  );
}
