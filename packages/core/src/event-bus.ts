import type { EngineEvent } from "@omegacode/contracts";
import type { Logger } from "./logger.ts";

export interface EventBus {
  emit(event: EngineEvent): void;
  subscribe(listener: (event: EngineEvent) => void): () => void;
}

/**
 * Synchronous fan-out. Events are delivered in the order they are emitted, which is the order
 * the engine persisted the changes they describe. A throwing listener is logged and skipped:
 * one broken subscriber must not stop the engine or starve the others.
 */
export function createEventBus(log: Logger): EventBus {
  const listeners = new Set<(event: EngineEvent) => void>();
  return {
    emit(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch (error) {
          log.error("event listener threw", { type: event.type, error: errorMessage(error) });
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
