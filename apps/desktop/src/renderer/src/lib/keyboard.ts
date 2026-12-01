/**
 * The keyboard map as data (docs/design.md §12). Handlers are bound from this table, and the
 * shortcuts table in Settings and every hint badge are rendered from it, so what the app
 * shows and what it does cannot drift apart.
 */

/** Where a shortcut applies. `global` and `approval` work anywhere in the window. */
export type ShortcutScope =
  | "global"
  | "approval"
  | "composer"
  | "timeline"
  | "changes"
  | "terminal";

export type ShortcutGroup =
  | "General"
  | "Threads"
  | "Panels"
  | "Composer"
  | "Approvals"
  | "Timeline"
  | "Changes"
  | "Terminal";

export interface KeyCombo {
  /** `KeyboardEvent.key`, lower-cased. */
  key: string;
  /** Physical key, for combos where a modifier changes what `key` reports (⌥⌘1 gives "¡"). */
  code?: string;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
  ctrl?: boolean;
}

interface ShortcutSpec {
  label: string;
  group: ShortcutGroup;
  scope: ShortcutScope;
  combos: readonly KeyCombo[];
  /** Overrides the generated key text, for ranges such as `⌘1–⌘9`. */
  display?: string;
  /** Typed characters and platform behaviour: listed in the table, never dispatched. */
  listedOnly?: boolean;
}

const digitCombos: KeyCombo[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => ({
  key: String(digit),
  code: `Digit${digit}`,
  meta: true,
}));

export const SHORTCUTS = {
  "palette.open": {
    label: "Command palette",
    group: "General",
    scope: "global",
    combos: [{ key: "k", meta: true }],
  },
  "settings.open": {
    label: "Settings",
    group: "General",
    scope: "global",
    combos: [{ key: ",", code: "Comma", meta: true }],
  },
  "focus.next": {
    label: "Cycle focus: sidebar, timeline, composer, inspector",
    group: "General",
    scope: "global",
    combos: [{ key: "f6", code: "F6" }],
  },
  "focus.previous": {
    label: "Cycle focus backwards",
    group: "General",
    scope: "global",
    combos: [{ key: "f6", code: "F6", shift: true }],
  },
  "focus.escape": {
    label: "Close popover, else focus composer",
    group: "General",
    scope: "global",
    combos: [{ key: "escape", code: "Escape" }],
  },

  "thread.new": {
    label: "New thread in current project",
    group: "Threads",
    scope: "global",
    combos: [{ key: "n", meta: true }],
  },
  "project.open": {
    label: "Open folder as project",
    group: "Threads",
    scope: "global",
    combos: [{ key: "o", meta: true }],
  },
  "thread.goto": {
    label: "Go to the nth visible thread",
    group: "Threads",
    scope: "global",
    combos: digitCombos,
    display: "⌘1–⌘9",
  },
  "thread.previous": {
    label: "Previous thread",
    group: "Threads",
    scope: "global",
    combos: [{ key: "arrowup", code: "ArrowUp", meta: true, alt: true }],
  },
  "thread.next": {
    label: "Next thread",
    group: "Threads",
    scope: "global",
    combos: [{ key: "arrowdown", code: "ArrowDown", meta: true, alt: true }],
  },
  "thread.nextAttention": {
    label: "Next thread that needs you (approval, error, unread)",
    group: "Threads",
    scope: "global",
    combos: [{ key: "j", meta: true }],
  },
  "sidebar.filter": {
    label: "Filter threads",
    group: "Threads",
    scope: "global",
    combos: [{ key: "f", code: "KeyF", meta: true, alt: true }],
  },

  "sidebar.toggle": {
    label: "Toggle sidebar",
    group: "Panels",
    scope: "global",
    combos: [{ key: "b", meta: true }],
  },
  "inspector.toggle": {
    label: "Toggle inspector",
    group: "Panels",
    scope: "global",
    combos: [{ key: "b", code: "KeyB", meta: true, alt: true }],
  },
  "inspector.changes": {
    label: "Changes",
    group: "Panels",
    scope: "global",
    combos: [{ key: "1", code: "Digit1", meta: true, alt: true }],
  },
  "inspector.terminal": {
    label: "Terminal",
    group: "Panels",
    scope: "global",
    combos: [
      { key: "2", code: "Digit2", meta: true, alt: true },
      { key: "`", code: "Backquote", ctrl: true },
    ],
  },
  "inspector.plan": {
    label: "Plan",
    group: "Panels",
    scope: "global",
    combos: [{ key: "3", code: "Digit3", meta: true, alt: true }],
  },

  "composer.focus": {
    label: "Focus composer",
    group: "Composer",
    scope: "global",
    combos: [{ key: "l", meta: true }],
  },
  "composer.send": {
    label: "Send or queue",
    group: "Composer",
    scope: "composer",
    combos: [{ key: "enter", code: "Enter" }],
  },
  "composer.newline": {
    label: "New line",
    group: "Composer",
    scope: "composer",
    combos: [{ key: "enter", code: "Enter", shift: true }],
    listedOnly: true,
  },
  "turn.stop": {
    label: "Stop the turn",
    group: "Composer",
    scope: "global",
    combos: [{ key: ".", code: "Period", meta: true }],
  },
  "composer.focusTimeline": {
    label: "Focus last timeline item (in an empty composer)",
    group: "Composer",
    scope: "composer",
    combos: [{ key: "arrowup", code: "ArrowUp" }],
  },
  "composer.cycleMode": {
    label: "Cycle permission mode",
    group: "Composer",
    scope: "composer",
    combos: [{ key: "tab", code: "Tab", shift: true }],
  },
  "composer.model": {
    label: "Model",
    group: "Composer",
    scope: "global",
    combos: [{ key: "m", meta: true, shift: true }],
  },
  "composer.effort": {
    label: "Effort",
    group: "Composer",
    scope: "global",
    combos: [{ key: "e", meta: true, shift: true }],
  },
  "composer.attach": {
    label: "Attach",
    group: "Composer",
    scope: "global",
    combos: [{ key: "a", meta: true, shift: true }],
  },
  "composer.mention": {
    label: "Mention file",
    group: "Composer",
    scope: "composer",
    combos: [{ key: "@" }],
    listedOnly: true,
  },
  "composer.slash": {
    label: "Slash command",
    group: "Composer",
    scope: "composer",
    combos: [{ key: "/" }],
    listedOnly: true,
  },

  "approval.allowOnce": {
    label: "Approval: allow once",
    group: "Approvals",
    scope: "approval",
    combos: [{ key: "enter", code: "Enter", meta: true }],
  },
  "approval.allowAlways": {
    label: "Approval: always allow",
    group: "Approvals",
    scope: "approval",
    combos: [{ key: "enter", code: "Enter", meta: true, shift: true }],
  },
  "approval.deny": {
    label: "Approval: deny",
    group: "Approvals",
    scope: "approval",
    combos: [{ key: "d", meta: true }],
  },
  "approval.denyWithFeedback": {
    label: "Approval: deny with feedback",
    group: "Approvals",
    scope: "approval",
    combos: [{ key: "d", meta: true, shift: true }],
  },
  "approval.show": {
    label: "Approval: show full request",
    group: "Approvals",
    scope: "approval",
    combos: [{ key: "i", meta: true }],
  },

  "timeline.previous": {
    label: "Move up",
    group: "Timeline",
    scope: "timeline",
    combos: [{ key: "arrowup", code: "ArrowUp" }],
  },
  "timeline.next": {
    label: "Move down",
    group: "Timeline",
    scope: "timeline",
    combos: [{ key: "arrowdown", code: "ArrowDown" }],
  },
  "timeline.expand": {
    label: "Expand",
    group: "Timeline",
    scope: "timeline",
    combos: [{ key: "arrowright", code: "ArrowRight" }],
  },
  "timeline.collapse": {
    label: "Collapse",
    group: "Timeline",
    scope: "timeline",
    combos: [{ key: "arrowleft", code: "ArrowLeft" }],
  },
  "timeline.toggle": {
    label: "Toggle",
    group: "Timeline",
    scope: "timeline",
    combos: [{ key: "enter", code: "Enter" }],
    listedOnly: true,
  },
  "timeline.copy": {
    label: "Copy item",
    group: "Timeline",
    scope: "timeline",
    combos: [{ key: "c", meta: true }],
  },

  "changes.previousFile": {
    label: "Previous file",
    group: "Changes",
    scope: "changes",
    combos: [{ key: "arrowup", code: "ArrowUp" }],
  },
  "changes.nextFile": {
    label: "Next file",
    group: "Changes",
    scope: "changes",
    combos: [{ key: "arrowdown", code: "ArrowDown" }],
  },
  "changes.nextHunk": {
    label: "Next hunk",
    group: "Changes",
    scope: "changes",
    combos: [{ key: "n" }],
  },
  "changes.previousHunk": {
    label: "Previous hunk",
    group: "Changes",
    scope: "changes",
    combos: [{ key: "p" }],
  },
  "changes.toggleView": {
    label: "Unified ↔ split",
    group: "Changes",
    scope: "changes",
    combos: [{ key: "v" }],
  },

  "terminal.newTab": {
    label: "New tab",
    group: "Terminal",
    scope: "terminal",
    combos: [{ key: "t", meta: true }],
  },
  "terminal.closeTab": {
    label: "Close tab",
    group: "Terminal",
    scope: "terminal",
    combos: [{ key: "w", meta: true }],
  },
  "terminal.previousTab": {
    label: "Previous tab",
    group: "Terminal",
    scope: "terminal",
    combos: [{ key: "[", code: "BracketLeft", meta: true, shift: true }],
  },
  "terminal.nextTab": {
    label: "Next tab",
    group: "Terminal",
    scope: "terminal",
    combos: [{ key: "]", code: "BracketRight", meta: true, shift: true }],
  },
} as const satisfies Record<string, ShortcutSpec>;

export type ShortcutId = keyof typeof SHORTCUTS;

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  "General",
  "Threads",
  "Panels",
  "Composer",
  "Approvals",
  "Timeline",
  "Changes",
  "Terminal",
];

// `Object.keys` widens to string[]; the keys of a const object are exactly its id union.
export const SHORTCUT_IDS = Object.keys(SHORTCUTS) as ShortcutId[];

export function shortcutSpec(id: ShortcutId): ShortcutSpec {
  return SHORTCUTS[id];
}

// ── Display ──────────────────────────────────────────────────────────────────

const KEY_SYMBOLS: Record<string, string> = {
  enter: "↵",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  escape: "Esc",
  tab: "Tab",
  backspace: "⌫",
};

export function formatCombo(combo: KeyCombo): string {
  const key = KEY_SYMBOLS[combo.key] ?? (combo.key.length === 1 ? combo.key.toUpperCase() : "");
  const named = key === "" ? combo.key.charAt(0).toUpperCase() + combo.key.slice(1) : key;
  return `${combo.ctrl ? "⌃" : ""}${combo.alt ? "⌥" : ""}${combo.shift ? "⇧" : ""}${combo.meta ? "⌘" : ""}${named}`;
}

/** The short form for hint badges and tooltips: the primary combo only. */
export function shortcutHint(id: ShortcutId): string {
  const spec = shortcutSpec(id);
  if (spec.display) return spec.display;
  const first = spec.combos[0];
  return first ? formatCombo(first) : "";
}

const ARIA_KEYS: Record<string, string> = {
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
};

/** The `aria-keyshortcuts` value for a shortcut, e.g. `Meta+Shift+Enter`. */
export function ariaKeyShortcuts(id: ShortcutId): string {
  return shortcutSpec(id)
    .combos.map((combo) => {
      const key = ARIA_KEYS[combo.key] ?? (combo.key.length === 1 ? combo.key.toUpperCase() : "");
      const named = key === "" ? combo.key.charAt(0).toUpperCase() + combo.key.slice(1) : key;
      const modifiers = [
        combo.ctrl ? "Control" : "",
        combo.alt ? "Alt" : "",
        combo.shift ? "Shift" : "",
        combo.meta ? "Meta" : "",
      ].filter(Boolean);
      return [...modifiers, named].join("+");
    })
    .join(" ");
}

/** The full form for the shortcuts table: every combo. */
export function shortcutKeys(id: ShortcutId): string {
  const spec = shortcutSpec(id);
  if (spec.display) return spec.display;
  return spec.combos.map(formatCombo).join(" or ");
}

// ── Matching ─────────────────────────────────────────────────────────────────

export interface KeyLike {
  key: string;
  code: string;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
}

function isLetter(key: string): boolean {
  return /^[a-z]$/.test(key);
}

export function comboMatches(combo: KeyCombo, event: KeyLike): boolean {
  if (event.metaKey !== (combo.meta ?? false)) return false;
  if (event.shiftKey !== (combo.shift ?? false)) return false;
  if (event.altKey !== (combo.alt ?? false)) return false;
  if (event.ctrlKey !== (combo.ctrl ?? false)) return false;
  if (event.key.toLowerCase() === combo.key) return true;
  // Letters match by what they type, so other keyboard layouts keep their mnemonics. The
  // physical key is the fallback only where a modifier rewrites `key` (⌥ on macOS, ⇧ on
  // punctuation).
  const layoutIndependent = combo.alt === true || !isLetter(combo.key);
  return layoutIndependent && combo.code !== undefined && event.code === combo.code;
}

/** For handlers attached to an element: does this event trigger the shortcut? */
export function matchesShortcut(event: KeyLike, id: ShortcutId): boolean {
  return shortcutSpec(id).combos.some((combo) => comboMatches(combo, event));
}

/** Index of the matching combo, for shortcuts whose combos carry meaning (`⌘1`–`⌘9`). */
export function matchingComboIndex(event: KeyLike, id: ShortcutId): number {
  return shortcutSpec(id).combos.findIndex((combo) => comboMatches(combo, event));
}

// ── Window-level dispatch ────────────────────────────────────────────────────

/** Return exactly `false` to decline, letting the key through; any other result means handled. */
export type ShortcutHandler = (event: KeyboardEvent) => unknown;

const handlers = new Map<ShortcutId, ShortcutHandler[]>();

/** Shortcuts that still work while a dialog covers the window. */
const WORKS_BEHIND_DIALOG: ReadonlySet<ShortcutId> = new Set(["palette.open", "settings.open"]);

function isWindowLevel(scope: ShortcutScope): boolean {
  return scope === "global" || scope === "approval";
}

/** Binds a handler; the most recently bound one wins. Returns the unbind function. */
export function bindShortcut(id: ShortcutId, handler: ShortcutHandler): () => void {
  const stack = handlers.get(id) ?? [];
  stack.push(handler);
  handlers.set(id, stack);
  return () => {
    const current = handlers.get(id);
    if (!current) return;
    const index = current.lastIndexOf(handler);
    if (index >= 0) current.splice(index, 1);
  };
}

/**
 * Runs the handler for a window-level shortcut. Returns true when one handled the event.
 * `dialogOpen` blocks everything that would act on content the dialog is hiding.
 */
export function dispatchShortcut(event: KeyboardEvent, dialogOpen: boolean): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  for (const id of SHORTCUT_IDS) {
    const spec = shortcutSpec(id);
    if (spec.listedOnly || !isWindowLevel(spec.scope)) continue;
    if (dialogOpen && !WORKS_BEHIND_DIALOG.has(id)) continue;
    if (!matchesShortcut(event, id)) continue;
    const handler = handlers.get(id)?.at(-1);
    if (!handler) continue;
    if (handler(event) === false) continue;
    event.preventDefault();
    return true;
  }
  return false;
}

/** Do two scopes ever listen at the same time? Used by the duplicate-binding test. */
export function scopesOverlap(a: ShortcutScope, b: ShortcutScope): boolean {
  return a === b || isWindowLevel(a) || isWindowLevel(b);
}
