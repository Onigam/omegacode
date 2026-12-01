import { cn } from "@/lib/cn";
import type { ThreadGlyph } from "@/state/selectors/sidebar";

/**
 * The running ring: a 270° arc. One of only two looping animations in the app.
 * `size` is in pixels and defaults to the status glyph size.
 */
export function Spinner({ size = 10, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={cn("shrink-0 animate-status-spin motion-reduce:animate-none", className)}
    >
      <path
        d="M8 2a6 6 0 1 0 6 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface StatusGlyphProps {
  glyph: ThreadGlyph;
  /** Greyed and motionless: the attention strip's zero counts. */
  inert?: boolean;
}

/**
 * A thread's state as a shape plus a colour, in a 16px slot (docs/design.md §3). Shapes
 * differ so the state never depends on colour alone. Idle renders an empty slot.
 */
export function StatusGlyph({ glyph, inert = false }: StatusGlyphProps) {
  const color = (token: string) => (inert ? "text-fg-disabled" : token);
  return (
    <span className="flex size-icon shrink-0 items-center justify-center" aria-hidden="true">
      {glyph === "running" ? (
        <Spinner className={cn(color("text-status-running"), inert && "animate-none")} />
      ) : null}
      {glyph === "approval" ? (
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
          className={color("text-status-approval")}
        >
          <path d="M5 0.5 9.5 5 5 9.5 0.5 5Z" fill="currentColor" />
        </svg>
      ) : null}
      {glyph === "unread" ? (
        <svg
          width="8"
          height="8"
          viewBox="0 0 8 8"
          aria-hidden="true"
          className={color("text-status-unread")}
        >
          <circle cx="4" cy="4" r="4" fill="currentColor" />
        </svg>
      ) : null}
      {glyph === "error" ? (
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
          className={color("text-status-error")}
        >
          <path d="M5 1 9.5 9h-9Z" fill="currentColor" />
        </svg>
      ) : null}
    </span>
  );
}
