// @vitest-environment node
import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it } from "vitest";
import {
  buildMenuTemplate,
  isHeldCloseShortcut,
  type KeyInput,
  SETTINGS_MENU_ID,
  sendSettingsShortcut,
} from "./menu.ts";

function build(isDevelopment: boolean, onSettings: () => void = () => {}) {
  return buildMenuTemplate({ appName: "Omega Code", isDevelopment, onSettings });
}

function items(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return template.flatMap((item) => [
    item,
    ...(Array.isArray(item.submenu) ? items(item.submenu) : []),
  ]);
}

function roles(template: MenuItemConstructorOptions[]): string[] {
  return items(template).flatMap((item) => (item.role === undefined ? [] : [item.role]));
}

describe("buildMenuTemplate", () => {
  it("has the app, Edit, View and Window menus, and no Help menu", () => {
    const template = build(false);
    expect(template.map((menu) => menu.label ?? menu.role)).toEqual([
      "Omega Code",
      "Edit",
      "View",
      "windowMenu",
    ]);
    expect(roles(template)).not.toContain("help");
  });

  it("offers the standard editing roles so copy and paste work", () => {
    expect(roles(build(false))).toEqual(
      expect.arrayContaining(["undo", "redo", "cut", "copy", "paste", "selectAll"]),
    );
  });

  it("shows Reload and the developer tools only in development", () => {
    const developerRoles = ["reload", "forceReload", "toggleDevTools"];
    expect(roles(build(true))).toEqual(expect.arrayContaining(developerRoles));
    for (const role of developerRoles) {
      expect(roles(build(false))).not.toContain(role);
    }
  });

  it("keeps the standard Window menu, whose Close Window item carries ⌘W", () => {
    // The role supplies the item and its shortcut; a custom item would have to restate both.
    expect(build(false).at(-1)).toEqual({ role: "windowMenu" });
    expect(JSON.stringify(build(false))).not.toMatch(/Command\+W|CmdOrCtrl\+W/);
  });

  it("wires Settings… to ⌘, and the callback", () => {
    let chosen = 0;
    const settings = items(build(false, () => chosen++)).find(
      (item) => item.id === SETTINGS_MENU_ID,
    );
    expect(settings?.label).toBe("Settings…");
    expect(settings?.accelerator).toBe("Command+,");
    // Electron passes the item, window and event; the template ignores them.
    (settings?.click as (() => void) | undefined)?.();
    expect(chosen).toBe(1);
  });

  it("gives every custom item an action and never mentions a website", () => {
    for (const template of [build(false), build(true)]) {
      for (const item of items(template)) {
        const isStructural = item.type === "separator" || item.submenu !== undefined;
        expect(isStructural || item.role !== undefined || item.click !== undefined).toBe(true);
      }
      expect(JSON.stringify(template)).not.toMatch(/https?:|www\./);
    }
  });
});

describe("sendSettingsShortcut", () => {
  it("presses and releases ⌘,", () => {
    const sent: unknown[] = [];
    sendSettingsShortcut({ sendInputEvent: (event) => sent.push(event) });
    expect(sent).toEqual([
      { type: "keyDown", keyCode: ",", modifiers: ["meta"] },
      { type: "keyUp", keyCode: ",", modifiers: ["meta"] },
    ]);
  });
});

describe("isHeldCloseShortcut", () => {
  const held: KeyInput = {
    type: "keyDown",
    key: "w",
    meta: true,
    control: false,
    alt: false,
    shift: false,
    isAutoRepeat: true,
  };

  it("is true for the repeats of a held ⌘W, whatever the caps lock state", () => {
    expect(isHeldCloseShortcut(held)).toBe(true);
    expect(isHeldCloseShortcut({ ...held, key: "W" })).toBe(true);
  });

  it.each<[string, Partial<KeyInput>]>([
    ["the first press", { isAutoRepeat: false }],
    ["the key release", { type: "keyUp" }],
    ["another key", { key: "q" }],
    ["W without ⌘", { meta: false }],
    ["⌃⌘W", { control: true }],
    ["⌥⌘W", { alt: true }],
    ["⇧⌘W", { shift: true }],
  ])("leaves %s alone", (_name, change) => {
    expect(isHeldCloseShortcut({ ...held, ...change })).toBe(false);
  });
});
