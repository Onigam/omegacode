/**
 * What each provider event means for a thread. This is the whole translation from the
 * provider port to the timeline, the requests and the turn; the `never` check at the end
 * makes a new event type a compile error until it is given a meaning here.
 */
import type { PermissionMode, TokenUsage, TurnId } from "@omegacode/contracts";
import { assertNever } from "../assert-never.ts";
import type { Logger } from "../logger.ts";
import type { ProviderEvent, TurnOutcome } from "../providers/port.ts";
import type { RequestDesk } from "./request-desk.ts";
import type { Timeline } from "./timeline.ts";

export interface ProviderEventTargets {
  timeline: Timeline;
  requests: RequestDesk;
  log: Logger;
  /** The running turn, which new items and requests belong to; null between turns. */
  activeTurnId(): TurnId | null;
  saveCursor(cursor: string): void;
  /** The session's permission mode changed without the engine asking for it. */
  modeChanged(mode: PermissionMode): void;
  /** The agent began a turn by itself. */
  agentTurnStarted(): void;
  recordUsage(usage: TokenUsage): void;
  finishTurn(outcome: TurnOutcome, usage: TokenUsage | null): void;
  sessionClosed(error: string | null): void;
}

export function applyProviderEvent(event: ProviderEvent, targets: ProviderEventTargets): void {
  const { timeline, requests } = targets;
  const turnId = targets.activeTurnId();
  // Only deltas may wait in the coalescer; every other event must come after them.
  if (event.type !== "text.delta" && event.type !== "tool.output") timeline.flush();

  switch (event.type) {
    case "session.cursor":
      targets.saveCursor(event.cursor);
      return;
    case "session.mode":
      targets.modeChanged(event.permissionMode);
      return;
    case "turn.started":
      targets.agentTurnStarted();
      return;
    case "text.delta":
      timeline.textDelta(turnId, event.key, event.channel, event.delta);
      return;
    case "text.done":
      timeline.textDone(turnId, event.key, event.channel, event.text);
      return;
    case "tool.started":
      timeline.toolStarted(turnId, event.key, event.toolName, event.detail, event.parentKey);
      return;
    case "tool.output":
      timeline.toolOutput(event.key, event.delta);
      return;
    case "tool.updated":
      timeline.toolUpdated(event.key, event);
      return;
    case "request.opened": {
      // A request is part of a turn; with none running there is nothing it could block.
      if (turnId === null) {
        targets.log.warn("request outside a turn ignored", { kind: event.request.kind });
        return;
      }
      const { toolKey } = event.request;
      const itemId = toolKey === null ? null : timeline.toolItemId(toolKey);
      requests.announce(event.requestKey, event.request, turnId, itemId);
      return;
    }
    case "request.withdrawn":
      requests.withdraw(event.requestKey);
      return;
    case "notice":
      timeline.notice(turnId, { level: event.level, code: event.code, text: event.text });
      return;
    case "usage":
      // Kept for the turn record; the contract has no live usage event.
      targets.recordUsage(event.usage);
      return;
    case "turn.finished":
      targets.finishTurn(event.outcome, event.usage);
      return;
    case "session.closed":
      targets.sessionClosed(event.error);
      return;
    default:
      assertNever(event);
  }
}
