/**
 * Theme and reading size live on <html> (`data-theme`, `data-font-size`), where tokens.css
 * reads them. The last values are also kept in localStorage so the next launch can apply
 * them before the first paint, instead of flashing the system theme until settings load.
 */
import type { ThemePreference } from "@omegacode/contracts";

const STORAGE_KEY = "omega.appearance.v1";

export interface Appearance {
  theme: ThemePreference;
  /** -1 small, 0 default, 1 large. */
  fontScale: number;
}

function write({ theme, fontScale }: Appearance): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (fontScale < 0) root.dataset.fontSize = "small";
  else if (fontScale > 0) root.dataset.fontSize = "large";
  else delete root.dataset.fontSize;
}

/**
 * Applies an appearance now. Transitions are switched off for the change, so every colour
 * flips in the same frame rather than controls fading after their backgrounds.
 */
export function applyAppearance(appearance: Appearance): void {
  const root = document.documentElement;
  root.dataset.switching = "";
  write(appearance);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
  } catch {
    // Without storage the next launch starts in the system theme; nothing else is lost.
  }
  // Two frames: one for the new styles to apply, one before transitions come back.
  requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.switching));
}

/** Called before the first render with whatever the previous launch saved. */
export function applyStoredAppearance(): void {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (typeof raw !== "object" || raw === null) return;
    const theme = "theme" in raw ? raw.theme : null;
    const fontScale = "fontScale" in raw ? raw.fontScale : null;
    if (theme !== "system" && theme !== "light" && theme !== "dark") return;
    write({ theme, fontScale: typeof fontScale === "number" ? fontScale : 0 });
  } catch {
    // Unreadable storage: keep the default from index.html.
  }
}
