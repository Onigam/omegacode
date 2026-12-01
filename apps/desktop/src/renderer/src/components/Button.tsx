import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";
import { ariaKeyShortcuts, type ShortcutId } from "@/lib/keyboard";
import { InlineShortcut } from "./Kbd";
import { Tooltip } from "./Tooltip";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-fg-on-accent hover:bg-accent-hover active:bg-accent-pressed font-medium",
  secondary: "bg-surface-overlay text-fg border border-line hover:bg-surface-2 active:bg-surface-3",
  ghost: "text-fg-muted hover:bg-hover hover:text-fg active:bg-pressed",
  danger: "text-danger border border-line hover:bg-danger-subtle active:bg-danger-subtle",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: "sm" | "md";
  /** Shown after the label, from the keyboard map. */
  shortcut?: ShortcutId;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}

export function Button({
  variant = "secondary",
  size = "md",
  shortcut,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
      {...rest}
      className={cn(
        "no-drag inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-sm text-base transition-colors duration-(--duration-instant)",
        "disabled:pointer-events-none disabled:text-fg-disabled disabled:bg-transparent disabled:border-line-subtle",
        size === "sm" ? "h-control-sm px-2" : "h-control px-2.5",
        VARIANTS[variant],
        className,
      )}
    >
      {children}
      {shortcut ? <InlineShortcut id={shortcut} /> : null}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name; also the tooltip. */
  label: string;
  shortcut?: ShortcutId;
  size?: "sm" | "md";
  tooltipSide?: "top" | "bottom" | "left" | "right";
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}

/** A square icon-only button. Always has an accessible name and a tooltip. */
export function IconButton({
  label,
  shortcut,
  size = "md",
  tooltipSide = "bottom",
  className,
  children,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip label={label} side={tooltipSide} {...(shortcut ? { shortcut } : {})}>
      <button
        type="button"
        aria-label={label}
        aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
        {...rest}
        className={cn(
          "no-drag inline-flex shrink-0 items-center justify-center rounded-sm text-fg-muted transition-colors duration-(--duration-instant)",
          "hover:bg-hover hover:text-fg active:bg-pressed disabled:pointer-events-none disabled:text-fg-disabled",
          "aria-pressed:bg-selected aria-pressed:text-fg",
          size === "sm" ? "size-control-sm" : "size-control",
          className,
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}
