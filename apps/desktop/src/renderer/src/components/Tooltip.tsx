import * as RadixTooltip from "@radix-ui/react-tooltip";
import type { ReactElement, ReactNode } from "react";
import type { ShortcutId } from "@/lib/keyboard";
import { ShortcutHint } from "./Kbd";

export const TooltipProvider = RadixTooltip.Provider;

interface TooltipProps {
  label: ReactNode;
  shortcut?: ShortcutId;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactElement;
}

/** A label for a control, with its shortcut when it has one. */
export function Tooltip({ label, shortcut, side = "bottom", children }: TooltipProps) {
  return (
    <RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-(--z-tooltip) flex animate-fade-in items-center gap-2 rounded-sm bg-surface-overlay px-2 py-1 text-sm text-fg shadow-popover"
        >
          {label}
          {shortcut ? <ShortcutHint id={shortcut} /> : null}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
