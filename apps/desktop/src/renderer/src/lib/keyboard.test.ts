import { describe, expect, it } from "vitest";
import {
  comboMatches,
  formatCombo,
  type KeyLike,
  matchesShortcut,
  matchingComboIndex,
  SHORTCUT_IDS,
  scopesOverlap,
  shortcutHint,
  shortcutKeys,
  shortcutSpec,
} from "./keyboard";

function key(partial: Partial<KeyLike> & { key: string }): KeyLike {
  return { code: "", metaKey: false, shiftKey: false, altKey: false, ctrlKey: false, ...partial };
}

describe("keyboard registry", () => {
  it("has no two shortcuts on the same keys where both could be listening", () => {
    const clashes: string[] = [];
    const active = SHORTCUT_IDS.filter((id) => !shortcutSpec(id).listedOnly);
    for (const [index, first] of active.entries()) {
      for (const second of active.slice(index + 1)) {
        const a = shortcutSpec(first);
        const b = shortcutSpec(second);
        if (!scopesOverlap(a.scope, b.scope)) continue;
        for (const combo of a.combos) {
          if (b.combos.some((other) => formatCombo(other) === formatCombo(combo))) {
            clashes.push(`${first} / ${second}: ${formatCombo(combo)}`);
          }
        }
      }
    }
    expect(clashes).toEqual([]);
  });

  it("gives every shortcut a label and at least one combo", () => {
    for (const id of SHORTCUT_IDS) {
      const spec = shortcutSpec(id);
      expect(spec.label, id).not.toBe("");
      expect(spec.combos.length, id).toBeGreaterThan(0);
    }
  });

  it("never lets a bare key grant permission", () => {
    for (const id of ["approval.allowOnce", "approval.allowAlways"] as const) {
      for (const combo of shortcutSpec(id).combos) expect(combo.meta, id).toBe(true);
    }
  });

  it("formats keys the way the design writes them", () => {
    expect(shortcutHint("palette.open")).toBe("⌘K");
    expect(shortcutHint("approval.allowAlways")).toBe("⇧⌘↵");
    expect(shortcutHint("approval.denyWithFeedback")).toBe("⇧⌘D");
    expect(shortcutHint("thread.previous")).toBe("⌥⌘↑");
    expect(shortcutHint("composer.cycleMode")).toBe("⇧Tab");
    expect(shortcutHint("focus.previous")).toBe("⇧F6");
    expect(shortcutHint("settings.open")).toBe("⌘,");
    expect(shortcutHint("thread.goto")).toBe("⌘1–⌘9");
    expect(shortcutKeys("inspector.terminal")).toBe("⌥⌘2 or ⌃`");
  });
});

describe("matching", () => {
  it("requires exactly the declared modifiers", () => {
    expect(matchesShortcut(key({ key: "Enter", metaKey: true }), "approval.allowOnce")).toBe(true);
    expect(matchesShortcut(key({ key: "Enter" }), "approval.allowOnce")).toBe(false);
    expect(
      matchesShortcut(key({ key: "Enter", metaKey: true, shiftKey: true }), "approval.allowOnce"),
    ).toBe(false);
    expect(matchesShortcut(key({ key: "Enter" }), "composer.send")).toBe(true);
    expect(matchesShortcut(key({ key: "Enter", metaKey: true }), "composer.send")).toBe(false);
  });

  it("matches shifted letters regardless of case", () => {
    expect(
      matchesShortcut(
        key({ key: "D", metaKey: true, shiftKey: true }),
        "approval.denyWithFeedback",
      ),
    ).toBe(true);
  });

  it("falls back to the physical key when ⌥ rewrites the character", () => {
    const optionOne = key({ key: "¡", code: "Digit1", metaKey: true, altKey: true });
    expect(matchesShortcut(optionOne, "inspector.changes")).toBe(true);
    expect(matchesShortcut(optionOne, "thread.goto")).toBe(false);
  });

  it("matches plain letters by what they type, not where they sit", () => {
    // Dvorak: the key at QWERTY's N position types B.
    const dvorakB = key({ key: "b", code: "KeyN", metaKey: true });
    expect(comboMatches({ key: "b", meta: true }, dvorakB)).toBe(true);
    expect(matchesShortcut(dvorakB, "thread.new")).toBe(false);
  });

  it("reports which of several combos matched", () => {
    expect(
      matchingComboIndex(key({ key: "3", code: "Digit3", metaKey: true }), "thread.goto"),
    ).toBe(2);
    expect(matchingComboIndex(key({ key: "x" }), "thread.goto")).toBe(-1);
  });
});
