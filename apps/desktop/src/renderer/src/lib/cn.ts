type ClassValue = string | false | null | undefined;

/** Joins class names, skipping falsy ones. Enough for this codebase; no merge logic needed. */
export function cn(...values: ClassValue[]): string {
  return values.filter(Boolean).join(" ");
}
