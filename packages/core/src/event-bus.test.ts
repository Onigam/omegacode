import type { EngineEvent } from "@omegacode/contracts";
import { ProjectId } from "@omegacode/contracts";
import { describe, expect, test } from "vitest";
import { createEventBus } from "./event-bus.ts";
import { type Logger, silentLogger } from "./logger.ts";

const event: EngineEvent = { type: "project.removed", projectId: ProjectId.parse("p") };

describe("event bus", () => {
  test("delivers to every subscriber until it unsubscribes", () => {
    const bus = createEventBus(silentLogger);
    const first: EngineEvent[] = [];
    const second: EngineEvent[] = [];
    const unsubscribe = bus.subscribe((received) => first.push(received));
    bus.subscribe((received) => second.push(received));
    bus.emit(event);
    unsubscribe();
    bus.emit(event);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(2);
  });

  test("a subscriber that throws is logged and does not starve the others", () => {
    const errors: string[] = [];
    const log: Logger = { ...silentLogger, error: (message) => errors.push(message) };
    const bus = createEventBus(log);
    const received: EngineEvent[] = [];
    bus.subscribe(() => {
      throw new Error("renderer went away");
    });
    bus.subscribe((delivered) => received.push(delivered));
    expect(() => bus.emit(event)).not.toThrow();
    expect(received).toEqual([event]);
    expect(errors).toEqual(["event listener threw"]);
  });
});
