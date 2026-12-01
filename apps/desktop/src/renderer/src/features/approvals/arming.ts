import { useRef } from "react";

/**
 * How long after a request appears its shortcuts and buttons stay inert, so a keystroke or
 * click already on its way cannot answer a request the user has not seen (docs/design.md §6).
 */
export const ARMING_DELAY_MS = 400;

/** Returns a function that says whether the request with this id has been visible long enough. */
export function useArmed(requestId: string | null): () => boolean {
  const shown = useRef<{ id: string | null; at: number }>({ id: null, at: 0 });
  // Stamped during render, not in an effect: the delay must start when the request is first
  // drawn, and an effect would run a frame later.
  if (shown.current.id !== requestId) shown.current = { id: requestId, at: Date.now() };
  return () => requestId !== null && Date.now() - shown.current.at >= ARMING_DELAY_MS;
}
