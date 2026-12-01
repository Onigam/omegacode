import { Check, Copy } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { cachedHighlight, type HighlightedLine, highlight, resolveLanguage } from "@/lib/highlight";

/** Lines that fit in the 360px cap at the default code line height. */
const COLLAPSED_LINES = 18;

function useHighlighted(code: string, language: string | null, enabled: boolean) {
  const [lines, setLines] = useState<HighlightedLine[] | null>(() =>
    language ? cachedHighlight(code, language) : null,
  );
  useEffect(() => {
    if (!language || !enabled) return;
    let current = true;
    void highlight(code, language).then((result) => {
      if (current) setLines(result);
    });
    return () => {
      current = false;
    };
  }, [code, language, enabled]);
  return lines;
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={() => void copyText(text).then(setCopied)}
      className="flex h-5 items-center gap-1 rounded-xs px-1.5 text-xs text-fg-subtle hover:bg-hover hover:text-fg"
    >
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      {copied ? "Copied" : label}
    </button>
  );
}

interface CodeBlockProps {
  code: string;
  /** The fence's info string, e.g. `ts`. */
  language: string | null;
  /** While the block is still streaming, highlighting waits: the text changes every frame. */
  streaming?: boolean;
}

/**
 * A fenced code block: 28px header with language and Copy, no wrapping, capped at 360px
 * until expanded. Plain text shows immediately; colours arrive when the highlighter is ready.
 */
export const CodeBlock = memo(function CodeBlock({
  code,
  language,
  streaming = false,
}: CodeBlockProps) {
  const resolved = resolveLanguage(language);
  const highlighted = useHighlighted(code, resolved, !streaming);
  const [expanded, setExpanded] = useState(false);
  const lineCount = code.split("\n").length;
  const collapsible = lineCount > COLLAPSED_LINES;

  return (
    <div className="overflow-hidden rounded-md border border-line-subtle bg-surface-1">
      <div className="flex h-7 items-center justify-between border-b border-line-subtle pr-1 pl-3">
        <span className="font-mono text-xs text-fg-subtle">{language ?? "text"}</span>
        <CopyButton text={code} />
      </div>
      <pre
        className={cn(
          "selectable overflow-x-auto px-3 py-2.5 font-mono text-code",
          collapsible && !expanded && "max-h-[360px] overflow-y-hidden",
        )}
      >
        <code>
          {highlighted
            ? highlighted.map((line, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: lines of static text have no identity but their position.
                <span key={index} className="block min-h-[1lh]">
                  {line.tokens.map((token, tokenIndex) => (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: tokens of one line, never reordered.
                      key={tokenIndex}
                      style={{
                        ...(token.color ? { color: token.color } : {}),
                        ...(token.italic ? { fontStyle: "italic" } : {}),
                      }}
                    >
                      {token.content}
                    </span>
                  ))}
                </span>
              ))
            : code}
        </code>
      </pre>
      {collapsible && !expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="focus-inset flex h-7 w-full items-center border-t border-line-subtle px-3 text-xs text-fg-muted hover:bg-hover hover:text-fg"
        >
          Show all {lineCount} lines
        </button>
      ) : null}
    </div>
  );
});
