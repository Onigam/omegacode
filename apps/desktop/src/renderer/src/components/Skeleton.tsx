import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";

/** True once `delayMs` has passed; loading states appear only if loading is actually slow. */
export function useDelayed(delayMs = 150): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(true), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs]);
  return elapsed;
}

const WIDTHS = ["w-3/5", "w-4/5", "w-2/5", "w-3/4", "w-1/2"];

/** Placeholder rows shown after 150 ms of loading (docs/design.md §11). */
export function SkeletonRows({ rows = 4, className }: { rows?: number; className?: string }) {
  const visible = useDelayed();
  if (!visible) return null;
  return (
    <div className={cn("flex flex-col gap-3", className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: identical static placeholders; the index is their identity.
          key={index}
          className={cn(
            "h-3 animate-skeleton rounded-xs bg-surface-2 motion-reduce:animate-none",
            WIDTHS[index % WIDTHS.length],
          )}
        />
      ))}
    </div>
  );
}
