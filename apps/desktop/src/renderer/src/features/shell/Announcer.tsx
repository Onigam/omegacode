import { X } from "lucide-react";
import { useEffect } from "react";
import { ui, useUiStore } from "@/state/ui-store";

/**
 * The one live region: `Turn finished`, `Error`, and — assertively — `Approval needed: …`.
 * Streaming text is never announced.
 */
export function LiveRegion() {
  const announcement = useUiStore((state) => state.announcement);
  // A live region speaks only when its text changes. Keying on the announcement's id swaps
  // the node, so the same words twice in a row ("Turn finished") are spoken twice.
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement && !announcement.assertive ? (
          <span key={announcement.id}>{announcement.text}</span>
        ) : null}
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {announcement?.assertive ? <span key={announcement.id}>{announcement.text}</span> : null}
      </div>
    </>
  );
}

const NOTICE_LIFETIME_MS = 8000;

function Notice({ id, message }: { id: number; message: string }) {
  useEffect(() => {
    const timer = setTimeout(() => ui.dismissNotice(id), NOTICE_LIFETIME_MS);
    return () => clearTimeout(timer);
  }, [id]);
  return (
    <div
      role="alert"
      className="flex max-w-lg items-start gap-2 rounded-md border border-danger-solid bg-surface-overlay py-2 pr-1.5 pl-3 text-sm text-fg shadow-popover"
    >
      <span className="selectable min-w-0 flex-1 break-words">{message}</span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => ui.dismissNotice(id)}
        className="flex size-5 shrink-0 items-center justify-center rounded-xs text-fg-subtle hover:bg-hover hover:text-fg"
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Failed actions (an RPC the engine rejected) as small notices at the top of the window.
 * They never take focus and never block; errors of a turn itself are inline cards instead.
 */
export function Notices() {
  const notices = useUiStore((state) => state.notices);
  if (notices.length === 0) return null;
  return (
    <div className="pointer-events-none fixed top-13 left-1/2 z-(--z-tooltip) flex -translate-x-1/2 flex-col items-center gap-2">
      {notices.map((notice) => (
        <div key={notice.id} className="pointer-events-auto">
          <Notice id={notice.id} message={notice.message} />
        </div>
      ))}
    </div>
  );
}
