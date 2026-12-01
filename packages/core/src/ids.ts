import { ItemId, ProjectId, RequestId, TerminalId, ThreadId, TurnId } from "@omegacode/contracts";
import type { IdGenerator } from "./deps.ts";

/** Typed identifiers on top of the raw generator. Parsing (not casting) applies the brand. */
export interface IdFactory {
  project(): ProjectId;
  thread(): ThreadId;
  turn(): TurnId;
  item(): ItemId;
  request(): RequestId;
  terminal(): TerminalId;
}

export function createIdFactory(ids: IdGenerator): IdFactory {
  return {
    project: () => ProjectId.parse(ids.next()),
    thread: () => ThreadId.parse(ids.next()),
    turn: () => TurnId.parse(ids.next()),
    item: () => ItemId.parse(ids.next()),
    request: () => RequestId.parse(ids.next()),
    terminal: () => TerminalId.parse(ids.next()),
  };
}
