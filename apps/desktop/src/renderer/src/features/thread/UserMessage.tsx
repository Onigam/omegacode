import type { UserMessageItem } from "@omegacode/contracts";
import { File, Image } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/** The user's message: a full-width block, clamped at eight lines until opened. */
export const UserMessage = memo(function UserMessage({ item }: { item: UserMessageItem }) {
  const text = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // Measured rather than guessed from length: wrapping depends on the column width.
  useLayoutEffect(() => {
    const element = text.current;
    if (element && !expanded) setOverflows(element.scrollHeight > element.clientHeight + 1);
  }, [expanded]);

  return (
    <div
      tabIndex={-1}
      data-timeline-item=""
      data-copy={item.text}
      className="rounded-lg bg-surface-1 px-3 py-2.5"
    >
      <p
        ref={text}
        className={cn(
          "selectable whitespace-pre-wrap break-words text-chat text-fg",
          !expanded && "line-clamp-8",
        )}
      >
        {item.text}
      </p>
      {overflows || expanded ? (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-1 text-xs text-fg-muted hover:text-fg"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
      {item.attachments.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {item.attachments.map((attachment) => (
            <li
              key={attachment.path}
              title={attachment.path}
              className="flex h-6 items-center gap-1.5 rounded-sm bg-surface-2 px-2 text-sm text-fg-muted"
            >
              {attachment.kind === "image" ? (
                <Image size={12} aria-hidden="true" />
              ) : (
                <File size={12} aria-hidden="true" />
              )}
              {attachment.name}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
});
