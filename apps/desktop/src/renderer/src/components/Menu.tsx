import * as Dropdown from "@radix-ui/react-dropdown-menu";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

export const Menu = Dropdown.Root;
export const MenuTrigger = Dropdown.Trigger;

/** Shared look of popover surfaces: `--surface-overlay` + `--elevation-2`. */
export const POPOVER_SURFACE =
  "z-(--z-popover) rounded-md bg-surface-overlay text-fg shadow-popover outline-none animate-popover-in";

export function MenuContent({
  className,
  children,
  ...rest
}: ComponentProps<typeof Dropdown.Content>) {
  return (
    <Dropdown.Portal>
      <Dropdown.Content
        sideOffset={4}
        collisionPadding={8}
        {...rest}
        className={cn(POPOVER_SURFACE, "min-w-44 p-1", className)}
      >
        {children}
      </Dropdown.Content>
    </Dropdown.Portal>
  );
}

interface MenuItemProps extends ComponentProps<typeof Dropdown.Item> {
  danger?: boolean;
  hint?: ReactNode;
  /** For items with a second line of description: the row grows to fit. */
  twoLine?: boolean;
}

export function MenuItem({ danger, hint, twoLine, className, children, ...rest }: MenuItemProps) {
  return (
    <Dropdown.Item
      {...rest}
      className={cn(
        "flex gap-2 rounded-sm px-2 text-base outline-none",
        twoLine ? "items-start py-1.5" : "h-row items-center",
        "data-highlighted:bg-hover data-disabled:text-fg-disabled",
        danger ? "text-danger" : "text-fg",
        className,
      )}
    >
      <span className={cn("min-w-0 flex-1", !twoLine && "truncate")}>{children}</span>
      {hint}
    </Dropdown.Item>
  );
}

export function MenuSeparator() {
  return <Dropdown.Separator className="my-1 h-px bg-line-subtle" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <Dropdown.Label className="px-2 pt-1.5 pb-1 text-xs font-medium text-fg-subtle">
      {children}
    </Dropdown.Label>
  );
}
