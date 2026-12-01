import { type ComponentProps, isValidElement, memo, type ReactNode, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/cn";
import { CodeBlock } from "./CodeBlock";
import { splitMarkdownBlocks } from "./split";

const REMARK_PLUGINS = [remarkGfm];

function isExternalLink(href: string | undefined): href is string {
  return href !== undefined && /^(https?:|mailto:)/i.test(href);
}

/**
 * Links never navigate the app: the shell intercepts `target="_blank"` clicks and opens them
 * in the default browser. Anything that is not a web or mail link is shown as plain text.
 */
function Link({ href, children }: ComponentProps<"a">) {
  if (!isExternalLink(href)) return <span>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer" title={href}>
      {children}
    </a>
  );
}

/**
 * The app loads nothing from the network, so a remote image is shown as its alt text and a
 * link. Only inline `data:` images render.
 */
function Image({ src, alt }: ComponentProps<"img">) {
  if (typeof src === "string" && src.startsWith("data:image/")) {
    return <img src={src} alt={alt ?? ""} className="max-w-full rounded-sm" />;
  }
  const label = alt && alt !== "" ? alt : "image";
  if (typeof src === "string" && isExternalLink(src)) {
    return (
      <a href={src} target="_blank" rel="noreferrer" title={src}>
        {label} ({src})
      </a>
    );
  }
  return <span>{label}</span>;
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

function languageOf(node: ReactNode): string | null {
  if (!isValidElement<{ className?: string }>(node)) return null;
  return node.props.className?.match(/language-([^\s]+)/)?.[1] ?? null;
}

function makeComponents(streaming: boolean): Components {
  return {
    a: Link,
    img: Image,
    // react-markdown renders a fence as <pre><code class="language-x">; take over at <pre>.
    pre: ({ children }) => (
      <CodeBlock
        code={textOf(children).replace(/\n$/, "")}
        language={languageOf(children)}
        streaming={streaming}
      />
    ),
    table: ({ children }) => (
      <div className="md-table">
        <table>{children}</table>
      </div>
    ),
  };
}

const SETTLED_COMPONENTS = makeComponents(false);
const STREAMING_COMPONENTS = makeComponents(true);

const MarkdownBlock = memo(function MarkdownBlock({
  source,
  streaming,
}: {
  source: string;
  streaming: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      components={streaming ? STREAMING_COMPONENTS : SETTLED_COMPONENTS}
    >
      {source}
    </ReactMarkdown>
  );
});

interface MarkdownProps {
  text: string;
  /** True while the text is still growing; only the last block is then treated as unstable. */
  streaming?: boolean;
  muted?: boolean;
}

/**
 * Agent markdown. The text is split into top-level blocks and each block is memoised on its
 * source, so a streaming delta re-parses and re-renders the final block only.
 */
export const Markdown = memo(function Markdown({
  text,
  streaming = false,
  muted = false,
}: MarkdownProps) {
  const blocks = useMemo(() => splitMarkdownBlocks(text), [text]);
  return (
    <div className={cn("md", muted && "md-muted")}>
      {blocks.map((block, index) => (
        <MarkdownBlock
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks only ever append; position is identity.
          key={index}
          source={block}
          streaming={streaming && index === blocks.length - 1}
        />
      ))}
    </div>
  );
});
