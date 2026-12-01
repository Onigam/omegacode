/** Test support: a fresh mapper per test, with its debug log captured. */
import { beforeEach } from "vitest";
import type { Logger } from "../../logger.ts";
import type { ProviderEvent } from "../port.ts";
import { createMessageMapper, type MessageMapper } from "./message-mapper.ts";

export interface MapperHarness {
  readonly mapper: MessageMapper;
  readonly debugLines: Array<{ message: string; fields: Record<string, unknown> | undefined }>;
  /** Maps the messages in order and returns every event they produced. */
  run(...messages: unknown[]): ProviderEvent[];
}

/** Call at the top of a test file; the harness is reset before each test. */
export function useMapper(): MapperHarness {
  let mapper = createMessageMapper(silent());
  let debugLines: MapperHarness["debugLines"] = [];

  function silent(): Logger {
    return {
      debug: (message, fields) => debugLines.push({ message, fields }),
      info() {},
      warn() {},
      error() {},
    };
  }

  beforeEach(() => {
    debugLines = [];
    mapper = createMessageMapper(silent());
  });

  return {
    get mapper() {
      return mapper;
    },
    get debugLines() {
      return debugLines;
    },
    run: (...messages) => messages.flatMap((message) => mapper.map(message).events),
  };
}

export const ofType = <T extends ProviderEvent["type"]>(events: ProviderEvent[], type: T) =>
  events.filter((event): event is Extract<ProviderEvent, { type: T }> => event.type === type);
