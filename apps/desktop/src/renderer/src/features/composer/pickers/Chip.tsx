import { ChevronDown } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";

interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `Full auto` is the only tinted chip. */
  tone?: "default" | "warning";
  caret?: boolean;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}

/** The compact trigger used for the model, mode and effort pickers, here and in the header. */
export function Chip({ tone = "default", caret = true, className, children, ...rest }: ChipProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "no-drag flex h-control-sm shrink-0 items-center gap-1 rounded-sm px-1.5 text-sm transition-colors duration-(--duration-instant)",
        tone === "warning"
          ? "bg-warning-subtle text-warning hover:bg-warning-subtle"
          : "text-fg-muted hover:bg-hover hover:text-fg aria-expanded:bg-selected aria-expanded:text-fg",
        className,
      )}
    >
      {children}
      {caret ? <ChevronDown size={12} aria-hidden="true" className="opacity-70" /> : null}
    </button>
  );
}
