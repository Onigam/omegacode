/**
 * What the shell remembers between launches: where the window was, and the theme, so the
 * window opens in the right place and appearance before the engine has started.
 *
 * The file lives in the user's data directory and is treated as untrusted input.
 */
import { ThemePreference } from "@omegacode/contracts";
import { z } from "zod";

const Bounds = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type Bounds = z.infer<typeof Bounds>;

const WindowState = z.object({
  bounds: Bounds.nullable().catch(null),
  theme: ThemePreference.catch("system"),
});
export type WindowState = z.infer<typeof WindowState>;

export const DEFAULT_WINDOW_STATE: WindowState = { bounds: null, theme: "system" };

export interface WindowSize {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}

/** Height of the strip that carries the traffic lights and the drag region. */
const TITLE_STRIP_HEIGHT = 44;
/** How much of that strip must be on a screen for the window to count as reachable. */
const MIN_VISIBLE_WIDTH = 120;
const MIN_VISIBLE_HEIGHT = 22;

export function parseWindowState(text: string | null): WindowState {
  if (text === null) {
    return DEFAULT_WINDOW_STATE;
  }
  try {
    const parsed = WindowState.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : DEFAULT_WINDOW_STATE;
  } catch {
    return DEFAULT_WINDOW_STATE;
  }
}

function overlap(start: number, length: number, otherStart: number, otherLength: number): number {
  return Math.min(start + length, otherStart + otherLength) - Math.max(start, otherStart);
}

/**
 * The bounds to open the window with. Saved bounds are used only when the title strip is
 * still on a connected display — a window restored onto a monitor that has since been
 * unplugged could not be dragged back. Without a position, the system centres the window.
 */
export function resolveInitialBounds(
  saved: Bounds | null,
  workAreas: readonly Bounds[],
  size: WindowSize,
): Partial<Bounds> & Pick<Bounds, "width" | "height"> {
  if (saved === null) {
    return { width: size.width, height: size.height };
  }
  const width = Math.max(saved.width, size.minWidth);
  const height = Math.max(saved.height, size.minHeight);
  const reachable = workAreas.some(
    (area) =>
      overlap(saved.x, width, area.x, area.width) >= MIN_VISIBLE_WIDTH &&
      overlap(saved.y, TITLE_STRIP_HEIGHT, area.y, area.height) >= MIN_VISIBLE_HEIGHT,
  );
  return reachable
    ? { x: saved.x, y: saved.y, width, height }
    : { width: size.width, height: size.height };
}

export interface WindowStateStore {
  read(): WindowState;
  /** Merges the change into what is on disk. Failures are reported, never thrown. */
  update(change: Partial<WindowState>): void;
}

export interface WindowStateFiles {
  /** Null when the file does not exist or cannot be read. */
  readText(): string | null;
  writeText(text: string): void;
}

export function createWindowStateStore(
  files: WindowStateFiles,
  onError: (error: unknown) => void,
): WindowStateStore {
  let state = parseWindowState(files.readText());
  return {
    read: () => state,
    update(change) {
      state = { ...state, ...change };
      try {
        files.writeText(`${JSON.stringify(state, null, 2)}\n`);
      } catch (error) {
        onError(error);
      }
    },
  };
}
