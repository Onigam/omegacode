import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { type ShortcutId, shortcutHint } from "@/lib/keyboard";

/** A key chip (docs/design.md §12). */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-4 items-center rounded-xs bg-surface-3 px-1 text-2xs font-medium text-fg-muted tabular",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** The key chip for a registered shortcut; text comes from the keyboard map. */
export function ShortcutHint({ id, className }: { id: ShortcutId; className?: string }) {
  return <Kbd {...(className ? { className } : {})}>{shortcutHint(id)}</Kbd>;
}

/**
 * A shortcut shown inside a button. It inherits the button's colour at reduced strength
 * rather than drawing its own chip, so it reads on accent and tinted backgrounds alike.
 * Hidden from assistive technology: the button exposes it through `aria-keyshortcuts`.
 */
export function InlineShortcut({ id }: { id: ShortcutId }) {
  return (
    <span className="ml-1.5 text-xs font-normal opacity-70 tabular" aria-hidden="true">
      {shortcutHint(id)}
    </span>
  );
}
