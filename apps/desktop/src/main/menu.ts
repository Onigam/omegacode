/**
 * The macOS application menu.
 *
 * The contract has exactly two IPC channels and the event channel carries engine events
 * only, so the menu cannot send commands to the UI. Menu items are therefore limited to
 * what the main process can do alone — with one exception, Settings: choosing it types the
 * shortcut (⌘,) into the page, which already handles that key. No item opens a website.
 *
 * ⌘W belongs to both sides. Close Window keeps the shortcut, and the terminal panel uses the
 * same key to close a tab. That works because a key press goes to the page first and
 * reaches the menu only if the page leaves it alone: with a terminal focused the page
 * handles ⌘W (and calls `preventDefault`), anywhere else the window closes.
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

/** The fields of Electron's `Input` that identify a shortcut. */
export interface KeyInput {
  type: string;
  key: string;
  meta: boolean;
  control: boolean;
  alt: boolean;
  shift: boolean;
  isAutoRepeat: boolean;
}

/**
 * True for the repeats of a held ⌘W. They are dropped before the page or the menu sees
 * them: holding the key a moment too long would otherwise close one terminal tab after
 * another and then, with none left to take the key, the window itself.
 */
export function isHeldCloseShortcut(input: KeyInput): boolean {
  return (
    input.type === "keyDown" &&
    input.isAutoRepeat &&
    input.meta &&
    !input.control &&
    !input.alt &&
    !input.shift &&
    input.key.toLowerCase() === "w"
  );
}
