/** Small pure formatters shared by the sidebar, the timeline and the inspector. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `48s`, `1m 12s`, `1h 4m` — for finished work. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    const seconds = totalSeconds % 60;
    return seconds === 0 ? `${totalMinutes}m` : `${totalMinutes}m ${seconds}s`;
  }
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/** `4.2s` for short tool runs, falling back to `formatDuration` from ten seconds up. */
export function formatStepDuration(ms: number): string {
  if (ms < 10_000) return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
  return formatDuration(ms);
}

/** `0:48`, `12:05` — a running clock. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** `950`, `18.4k`, `1.2M`. */
export function formatCount(value: number): string {
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${trimZero((value / 1000).toFixed(1))}k`;
  return `${trimZero((value / 1_000_000).toFixed(1))}M`;
}

function trimZero(text: string): string {
  return text.endsWith(".0") ? text.slice(0, -2) : text;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Sidebar time: `now`, `2m`, `3h`, `Tue`, `12 Mar`. */
export function formatRelativeTime(timestamp: number, now: number): string {
  const age = Math.max(0, now - timestamp);
  if (age < MINUTE) return "now";
  if (age < HOUR) return `${Math.floor(age / MINUTE)}m`;
  if (age < DAY) return `${Math.floor(age / HOUR)}h`;
  const date = new Date(timestamp);
  if (age < 7 * DAY) return WEEKDAYS[date.getDay()] ?? "";
  return `${date.getDate()} ${MONTHS[date.getMonth()] ?? ""}`;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** Splits a path into its directory (with trailing slash) and file name. */
export function splitPath(path: string): { directory: string; name: string } {
  const index = path.lastIndexOf("/");
  if (index < 0) return { directory: "", name: path };
  return { directory: path.slice(0, index + 1), name: path.slice(index + 1) };
}

/** Shows a path relative to the working directory when it lies inside it. */
export function relativePath(path: string, cwd: string | null): string {
  if (!cwd) return path;
  const base = cwd.endsWith("/") ? cwd : `${cwd}/`;
  if (path.startsWith(base)) return path.slice(base.length);
  return path === cwd ? "." : path;
}

/** Abbreviates the home directory as `~`, the way a shell prompt does. */
export function tildePath(path: string): string {
  return path.replace(/^\/(?:Users|home)\/[^/]+/, "~");
}

/**
 * A directory short enough for a one-line label: the home directory as `~`, and for a deep
 * path only its last two folders, since the end is the part that tells folders apart.
 */
export function shortPath(path: string): string {
  const tilde = tildePath(path);
  const parts = tilde.split("/").filter((part) => part !== "");
  if (tilde.length <= 40 || parts.length <= 3) return tilde;
  return `…/${parts.slice(-2).join("/")}`;
}

export function joinPath(directory: string, relative: string): string {
  if (relative.startsWith("/")) return relative;
  return `${directory.replace(/\/+$/, "")}/${relative}`;
}

/** Strips the scheme for display: `example.com/docs`. */
export function displayUrl(target: string): string {
  return target.replace(/^[a-z]+:\/\//i, "").replace(/\/$/, "");
}

export function lastLines(text: string, count: number): { lines: string[]; total: number } {
  const all = text.replace(/\n$/, "").split("\n");
  return { lines: all.slice(-count), total: all.length };
}
