/**
 * The macOS application menu.
 *
 * The contract has exactly two IPC channels and the event channel carries engine events
 * only, so the menu cannot send commands to the UI. Menu items are therefore limited to
 * what the main process can do alone — with one exception, Settings: choosing it types the
 * shortcut (⌘,) into the page, which already handles that key. No item opens a website.
 */
import type { MenuItemConstructorOptions } from "electron";

export interface MenuOptions {
  appName: string;
  /** Adds Reload and the developer tools to the View menu. */
  isDevelopment: boolean;
  /** Called when the user chooses Settings… from the menu. */
  onSettings(): void;
}

export const SETTINGS_MENU_ID = "settings";

export function buildMenuTemplate(options: MenuOptions): MenuItemConstructorOptions[] {
  const developerItems: MenuItemConstructorOptions[] = options.isDevelopment
    ? [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
      ]
    : [];

  return [
    {
      label: options.appName,
      submenu: [
        { role: "about", label: `About ${options.appName}` },
        { type: "separator" },
        {
          id: SETTINGS_MENU_ID,
          label: "Settings…",
          accelerator: "Command+,",
          click: () => options.onSettings(),
        },
        { type: "separator" },
        { role: "hide", label: `Hide ${options.appName}` },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit", label: `Quit ${options.appName}` },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        ...developerItems,
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ];
}

export interface KeyInputTarget {
  sendInputEvent(event: { type: "keyDown" | "keyUp"; keyCode: string; modifiers: "meta"[] }): void;
}

/**
 * Types ⌘, into the page. The page sees an ordinary key press, so the menu item and the
 * physical shortcut share one code path in the UI. A synthesized event carries no native
 * event, so it cannot come back and trigger the menu item again.
 */
export function sendSettingsShortcut(target: KeyInputTarget): void {
  target.sendInputEvent({ type: "keyDown", keyCode: ",", modifiers: ["meta"] });
  target.sendInputEvent({ type: "keyUp", keyCode: ",", modifiers: ["meta"] });
}
