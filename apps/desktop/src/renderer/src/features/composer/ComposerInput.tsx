import type { Thread } from "@omegacode/contracts";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { focusLastTimelineItem } from "@/lib/focus";
import { matchesShortcut } from "@/lib/keyboard";
import { sendDraft, updateThread } from "@/state/actions";
import { composer, useComposerStore } from "@/state/composer-store";
import { attachmentFor, pathsFromText } from "./attachments";
import { type CompletionItem, CompletionMenu } from "./CompletionMenu";
import { completionAt, insertMention, mentionSegments } from "./completion";
import { nextMode } from "./modes";
import { matchSlashCommands, SLASH_COMMANDS } from "./slash-commands";
import { useFileSearch } from "./useFileSearch";

/** Typography and padding shared by the textarea and the layer drawn behind it. */
const FIELD_BOX = "px-3.5 pt-3 pb-1 text-chat whitespace-pre-wrap break-words";

/**
 * Draws each `@path` mention as a chip. A textarea cannot style part of its text, so the
 * chips are painted on a layer behind it that lays the same text out the same way; the
 * layer's own text is invisible and only the chip backgrounds show through.
 */
function MentionChips({ text, ref }: { text: string; ref: Ref<HTMLDivElement> }) {
  const segments = useMemo(() => mentionSegments(text), [text]);
  if (!segments.some((segment) => segment.mention)) return null;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden text-transparent ${FIELD_BOX}`}
    >
      {segments.map((segment, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: segments are derived from the text in order.
          key={index}
          className={
            segment.mention
              ? "rounded-xs bg-accent-subtle shadow-[0_0_0_2px_var(--accent-subtle)]"
              : undefined
          }
        >
          {segment.text}
        </span>
      ))}
    </div>
  );
}

/** The composer grows to this share of the window height, then scrolls. */
const MAX_HEIGHT_RATIO = 0.4;

interface ComposerInputProps {
  thread: Thread;
  busy: boolean;
}

/**
 * The message field: autosizing textarea, `@` file mentions, `/` commands, path paste.
 * ↵ sends or queues, ⇧↵ is a newline, and ⌘↵ is deliberately not handled here: it belongs
 * to approvals alone.
 */
export function ComposerInput({ thread, busy }: ComposerInputProps) {
  const threadId = thread.id;
  const text = useComposerStore((state) => state.drafts[threadId]?.text ?? "");
  const input = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  /** The completion the user closed with Esc; it stays closed until the token changes. */
  const [dismissed, setDismissed] = useState<string | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const chips = useRef<HTMLDivElement>(null);
  const listId = useId();

  const completion = useMemo(() => completionAt(text, caret), [text, caret]);
  const token = completion ? `${completion.kind}:${completion.start}:${completion.query}` : null;
  const open = completion !== null && dismissed !== token;
  const files = useFileSearch(
    threadId,
    open && completion.kind === "mention" ? completion.query : null,
  );

  const items: CompletionItem[] = useMemo(() => {
    if (!open) return [];
    if (completion.kind === "slash") {
      return matchSlashCommands(completion.query).map((command) => ({
        id: command.name,
        kind: "command",
        value: `/${command.name}`,
        description: command.description,
      }));
    }
    return (files ?? []).map((path) => ({ id: path, kind: "file", value: path }));
  }, [open, completion, files]);
  const menuVisible = open && (completion.kind === "slash" ? items.length > 0 : files !== null);
  const active = Math.min(activeIndex, Math.max(0, items.length - 1));

  // Grow with the content, up to the cap; `auto` first so it can also shrink.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height depends on the text even though the effect reads it from the DOM.
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    const cap = Math.round(window.innerHeight * MAX_HEIGHT_RATIO);
    element.style.height = `${Math.min(element.scrollHeight, cap)}px`;
    if (pendingCaret.current !== null) {
      element.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [text]);

  const pick = (item: CompletionItem) => {
    if (!completion) return;
    if (item.kind === "command") {
      composer.setText(threadId, "");
      SLASH_COMMANDS.find((command) => `/${command.name}` === item.value)?.run(threadId);
      return;
    }
    const next = insertMention(text, completion, item.value);
    pendingCaret.current = next.caret;
    composer.setText(threadId, next.text);
    setCaret(next.caret);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (menuVisible) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((active + step + items.length) % Math.max(1, items.length));
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && !event.metaKey) {
        const item = items[active];
        if (item) {
          event.preventDefault();
          pick(item);
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(token);
        return;
      }
    }
    if (matchesShortcut(event, "composer.send")) {
      event.preventDefault();
      void sendDraft(threadId);
    } else if (matchesShortcut(event, "composer.cycleMode")) {
      event.preventDefault();
      void updateThread({ threadId, permissionMode: nextMode(thread.permissionMode) });
    } else if (matchesShortcut(event, "composer.focusTimeline") && text === "") {
      event.preventDefault();
      focusLastTimelineItem();
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const paths = pathsFromText(event.clipboardData.getData("text/plain"));
    if (!paths) return;
    event.preventDefault();
    composer.addAttachments(threadId, paths.map(attachmentFor));
  };

  return (
    <div className="relative">
      {menuVisible ? (
        <CompletionMenu
          listId={listId}
          label={completion.kind === "slash" ? "Commands" : "Project files"}
          items={items}
          activeIndex={active}
          onPick={pick}
          onHover={setActiveIndex}
        />
      ) : null}
      <MentionChips text={text} ref={chips} />
      <textarea
        ref={input}
        data-composer-input=""
        rows={2}
        value={text}
        aria-label="Message"
        aria-autocomplete="list"
        aria-controls={menuVisible ? listId : undefined}
        aria-activedescendant={menuVisible && items.length > 0 ? `${listId}-${active}` : undefined}
        placeholder={
          busy
            ? "Queue a follow-up…"
            : "Ask for a change, a fix or an explanation — @ for files, / for commands"
        }
        onChange={(event) => {
          composer.setText(threadId, event.target.value);
          setCaret(event.target.selectionStart);
          setActiveIndex(0);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        // Keep the chip layer aligned once the text is long enough to scroll.
        onScroll={(event) => {
          if (chips.current) chips.current.scrollTop = event.currentTarget.scrollTop;
        }}
        className={`relative block max-h-[40vh] min-h-11 w-full resize-none bg-transparent text-fg outline-none focus-visible:outline-none ${FIELD_BOX}`}
      />
    </div>
  );
}
