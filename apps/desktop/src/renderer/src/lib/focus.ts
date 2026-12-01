/** Focus movement between the window's regions (F6, ⌘L, Esc). DOM lookups, no React state. */

export const FOCUS_REGIONS = ["sidebar", "timeline", "composer", "inspector"] as const;
export type FocusRegion = (typeof FOCUS_REGIONS)[number];

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusComposer(): void {
  document.querySelector<HTMLElement>("[data-composer-input]")?.focus();
}

export function focusRegion(region: FocusRegion): boolean {
  if (region === "composer") {
    const input = document.querySelector<HTMLElement>("[data-composer-input]");
    input?.focus();
    return input !== null;
  }
  const container = document.querySelector<HTMLElement>(`[data-focus-region="${region}"]`);
  if (!container) return false;
  // Prefer where the user last was in the region (its tab stop), then anything focusable.
  const target =
    container.querySelector<HTMLElement>('[tabindex="0"]') ??
    container.querySelector<HTMLElement>(FOCUSABLE) ??
    container;
  target.focus();
  return true;
}

function currentRegion(): FocusRegion | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  if (active.closest("[data-composer-input]")) return "composer";
  const name = active.closest<HTMLElement>("[data-focus-region]")?.dataset.focusRegion;
  return FOCUS_REGIONS.find((region) => region === name) ?? null;
}

/** F6 / ⇧F6: moves to the next region that exists, skipping hidden panels. */
export function cycleFocusRegion(direction: 1 | -1): void {
  const current = currentRegion();
  const start = current === null ? (direction === 1 ? -1 : 0) : FOCUS_REGIONS.indexOf(current);
  for (let step = 1; step <= FOCUS_REGIONS.length; step += 1) {
    const index = (start + direction * step + FOCUS_REGIONS.length * 2) % FOCUS_REGIONS.length;
    const region = FOCUS_REGIONS[index];
    if (region && focusRegion(region)) return;
  }
}

/** ↑ in an empty composer: the last item of the timeline. */
export function focusLastTimelineItem(): void {
  const items = document.querySelectorAll<HTMLElement>("[data-timeline-item]");
  items[items.length - 1]?.focus();
}
