import { cn } from "@/lib/cn";

interface Option<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface SegmentedProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  size?: "sm" | "md";
}

/** A small one-of-n switch (`System | Light | Dark`, `Unified | Split`). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  size = "md",
}: SegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="no-drag inline-flex shrink-0 rounded-sm bg-surface-2 p-0.5"
    >
      {options.map((option) => (
        // biome-ignore lint/a11y/useSemanticElements: a segmented control is a radio group drawn as buttons; native radios cannot be styled this way.
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded-xs px-2 text-sm text-fg-muted transition-colors duration-(--duration-instant)",
            "hover:text-fg disabled:pointer-events-none disabled:text-fg-disabled",
            "aria-checked:bg-surface-overlay aria-checked:text-fg aria-checked:shadow-raised",
            size === "sm" ? "h-5" : "h-6",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
