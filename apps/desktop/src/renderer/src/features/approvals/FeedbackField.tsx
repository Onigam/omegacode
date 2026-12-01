import { useEffect, useRef, useState } from "react";
import { focusComposer } from "@/lib/focus";

interface FeedbackFieldProps {
  onSubmit: (feedback: string) => void;
  onCancel: () => void;
}

/** Replaces the approval buttons: one line of guidance for the agent. ↵ sends, Esc goes back. */
export function FeedbackField({ onSubmit, onCancel }: FeedbackFieldProps) {
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);

  // The user asked for this field, so unlike the bar itself it does take focus.
  useEffect(() => {
    input.current?.focus();
  }, []);

  return (
    <div className="flex items-center gap-2">
      <input
        ref={input}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.metaKey && !event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();
            if (value.trim() === "") return;
            onSubmit(value.trim());
            focusComposer();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
            focusComposer();
          }
        }}
        aria-label="Tell the agent what to do instead"
        placeholder="Tell the agent what to do instead"
        className="h-control min-w-0 flex-1 rounded-sm border border-line-control bg-surface-overlay px-2 text-base text-fg"
      />
      <span className="shrink-0 text-xs text-fg-muted">↵ to send · Esc to go back</span>
    </div>
  );
}
