/**
 * Terminal sessions: one xterm.js instance per PTY, kept alive while its tab exists so
 * switching tabs, panels or threads never loses scrollback. The emulator is imported here
 * only, and this module is itself loaded lazily when the Terminal tab first opens.
 */
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { create } from "zustand";
import { api, errorMessage } from "@/lib/bridge";
import { onTerminalEvent } from "@/lib/terminal-bus";
import { useEngineStore } from "@/state/engine-store";
import { ui } from "@/state/ui-store";
import { onAppearanceChange, readTerminalFont, readTerminalTheme } from "./theme";

export interface TerminalTab {
  id: string;
  title: string;
  exited: boolean;
}

interface ThreadTerminals {
  tabs: TerminalTab[];
  activeId: string | null;
}

interface TerminalState {
  byThread: Readonly<Record<string, ThreadTerminals>>;
}

interface Session {
  threadId: string;
  terminal: Terminal;
  fit: FitAddon;
  /** The element xterm renders into; moved between containers as tabs switch. */
  host: HTMLDivElement;
  opened: boolean;
}

const EMPTY: ThreadTerminals = { tabs: [], activeId: null };
const sessions = new Map<string, Session>();
/** Output that arrived before its session was registered (the RPC reply can lose the race). */
const early = new Map<string, string[]>();
const opening = new Set<string>();
let counter = 0;

export const useTerminalStore = create<TerminalState>(() => ({ byThread: {} }));

function update(threadId: string, change: (current: ThreadTerminals) => ThreadTerminals): void {
  useTerminalStore.setState((state) => ({
    byThread: { ...state.byThread, [threadId]: change(state.byThread[threadId] ?? EMPTY) },
  }));
}

onTerminalEvent((event) => {
  const session = sessions.get(event.terminalId);
  if (event.type === "data") {
    if (session) session.terminal.write(event.data);
    else early.set(event.terminalId, [...(early.get(event.terminalId) ?? []), event.data]);
    return;
  }
  if (!session) return;
  session.terminal.write("\r\n[Process exited]\r\n");
  update(session.threadId, (current) => ({
    ...current,
    tabs: current.tabs.map((tab) => (tab.id === event.terminalId ? { ...tab, exited: true } : tab)),
  }));
});

onAppearanceChange(() => {
  const theme = readTerminalTheme();
  const font = readTerminalFont();
  for (const session of sessions.values()) {
    session.terminal.options.theme = theme;
    session.terminal.options.fontFamily = font.fontFamily;
    session.terminal.options.fontSize = font.fontSize;
  }
});

// A removed thread takes its terminals with it.
useEngineStore.subscribe((state, previous) => {
  if (state.threads === previous.threads) return;
  for (const [terminalId, session] of sessions) {
    if (!state.threads[session.threadId]) void closeTerminal(terminalId);
  }
});

/** Opens a new PTY in the thread's folder and makes its tab active. */
export async function openTerminal(threadId: string): Promise<void> {
  if (opening.has(threadId)) return;
  opening.add(threadId);
  const terminal = new Terminal({
    ...readTerminalFont(),
    theme: readTerminalTheme(),
    lineHeight: 1.3,
    // A blinking cursor would be a third looping animation; the design allows two.
    cursorBlink: false,
    scrollback: 5000,
    macOptionIsMeta: true,
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  try {
    const { terminalId } = await api.call("terminal.open", {
      threadId,
      cols: terminal.cols,
      rows: terminal.rows,
    });
    const host = document.createElement("div");
    host.className = "h-full w-full";
    sessions.set(terminalId, { threadId, terminal, fit, host, opened: false });
    terminal.onData(
      (data) => void api.call("terminal.write", { terminalId, data }).catch(() => {}),
    );
    terminal.onResize(
      ({ cols, rows }) =>
        void api.call("terminal.resize", { terminalId, cols, rows }).catch(() => {}),
    );
    for (const data of early.get(terminalId) ?? []) terminal.write(data);
    early.delete(terminalId);
    counter += 1;
    const title = `Terminal ${counter}`;
    update(threadId, (current) => ({
      tabs: [...current.tabs, { id: terminalId, title, exited: false }],
      activeId: terminalId,
    }));
  } catch (error) {
    terminal.dispose();
    ui.notify(errorMessage(error));
  } finally {
    opening.delete(threadId);
  }
}

/** Shows a session inside `container`, sizing it to fit. */
export function attachTerminal(terminalId: string, container: HTMLElement): void {
  const session = sessions.get(terminalId);
  if (!session) return;
  container.replaceChildren(session.host);
  if (!session.opened) {
    session.terminal.open(session.host);
    session.opened = true;
  }
  fitTerminal(terminalId);
  session.terminal.focus();
}

export function fitTerminal(terminalId: string): void {
  const session = sessions.get(terminalId);
  // Fitting a hidden element would compute a zero-sized terminal.
  if (!session?.opened || session.host.offsetWidth === 0) return;
  try {
    session.fit.fit();
  } catch {
    // The renderer is not ready on the very first frame; the resize observer fits again.
  }
}

export function activateTerminal(threadId: string, terminalId: string): void {
  update(threadId, (current) => ({ ...current, activeId: terminalId }));
}

/** Moves to the previous or next tab, wrapping around. */
export function cycleTerminal(threadId: string, step: 1 | -1): void {
  update(threadId, (current) => {
    const index = current.tabs.findIndex((tab) => tab.id === current.activeId);
    const next =
      current.tabs[(index + step + current.tabs.length) % Math.max(1, current.tabs.length)];
    return next ? { ...current, activeId: next.id } : current;
  });
}

export async function closeTerminal(terminalId: string): Promise<void> {
  const session = sessions.get(terminalId);
  if (!session) return;
  sessions.delete(terminalId);
  session.terminal.dispose();
  session.host.remove();
  update(session.threadId, (current) => {
    const tabs = current.tabs.filter((tab) => tab.id !== terminalId);
    const activeId = current.activeId === terminalId ? (tabs.at(-1)?.id ?? null) : current.activeId;
    return { tabs, activeId };
  });
  // Closing an already-exited PTY is not an error worth showing.
  await api.call("terminal.close", { terminalId }).catch(() => {});
}
