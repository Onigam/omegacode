import { useEffect, useRef } from "react";
import { bindShortcut, type ShortcutHandler, type ShortcutId } from "./keyboard";

/** Binds a window-level shortcut for as long as the component is mounted and `enabled`. */
export function useShortcut(id: ShortcutId, handler: ShortcutHandler, enabled = true): void {
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return bindShortcut(id, (event) => latest.current(event));
  }, [id, enabled]);
}
