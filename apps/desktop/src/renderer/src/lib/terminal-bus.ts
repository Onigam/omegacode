/**
 * Carries terminal output from the event stream to the terminal sessions without the effect
 * layer importing the terminal emulator (which is loaded only when the Terminal tab opens).
 */
export type TerminalEvent =
  | { type: "data"; terminalId: string; data: string }
  | { type: "exited"; terminalId: string; exitCode: number | null };

type Listener = (event: TerminalEvent) => void;

const listeners = new Set<Listener>();

export function onTerminalEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitTerminalEvent(event: TerminalEvent): void {
  for (const listener of [...listeners]) listener(event);
}
