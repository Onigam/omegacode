/**
 * `system` messages → events. Pure apart from the two flags in `SystemState`, which
 * coalesce repeats (one notice per retry streak, one per compaction).
 */
import type { ProviderEvent } from "../port.ts";
import {
  SystemApiRetrySchema,
  SystemInitSchema,
  SystemLocalCommandOutputSchema,
  SystemPermissionDeniedSchema,
  SystemStatusSchema,
} from "./message-schemas.ts";

export interface SystemState {
  /** A retry notice was shown and no response has arrived since. */
  retrying: boolean;
  /** A compaction was announced and its boundary has not arrived yet. */
  compacting: boolean;
}

export interface SystemOutput {
  events: ProviderEvent[];
  sessionId: string | null;
  model: string | null;
  /** A tool call that a rule or the permission mode refused without asking the user. */
  denied: { toolUseId: string; reason: string | null } | null;
}

const COMPACTED_TEXT = "Earlier messages were summarised to free up space in the context window.";

/** Returns null for a subtype this adapter does not know, or cannot read. */
export function mapSystemMessage(
  subtype: string,
  message: unknown,
  state: SystemState,
): SystemOutput | null {
  const output = (events: ProviderEvent[] = []): SystemOutput => ({
    events,
    sessionId: null,
    model: null,
    denied: null,
  });
  const compacted = (): SystemOutput => {
    // Announced once per compaction, whichever of the two signals comes first.
    if (state.compacting) return output();
    state.compacting = true;
    return output([
      { type: "notice", level: "info", code: "context_compacted", text: COMPACTED_TEXT },
    ]);
  };

  switch (subtype) {
    case "init": {
      const init = SystemInitSchema.safeParse(message);
      if (!init.success) return null;
      return { ...output(), sessionId: init.data.session_id, model: init.data.model ?? null };
    }
    case "status": {
      const status = SystemStatusSchema.safeParse(message);
      if (!status.success) return null;
      if (status.data.compact_result === "failed") {
        state.compacting = false;
        const reason = status.data.compact_error?.trim();
        const text = reason
          ? `The conversation could not be compacted: ${reason}`
          : "The conversation could not be compacted.";
        return output([{ type: "notice", level: "warning", code: "generic", text }]);
      }
      return status.data.status === "compacting" ? compacted() : output();
    }
    case "compact_boundary": {
      const result = compacted();
      state.compacting = false;
      return result;
    }
    case "api_retry": {
      const retry = SystemApiRetrySchema.safeParse(message);
      if (!retry.success) return null;
      if (state.retrying) return output();
      state.retrying = true;
      const { error, error_status: status } = retry.data;
      const limited =
        status === 429 || status === 529 || error === "rate_limit" || error === "overloaded";
      return output([
        {
          type: "notice",
          level: "warning",
          code: limited ? "rate_limited" : "provider_error",
          text: limited
            ? "Claude is rate limited or overloaded. Retrying…"
            : "The request to Claude failed. Retrying…",
        },
      ]);
    }
    case "permission_denied": {
      const denied = SystemPermissionDeniedSchema.safeParse(message);
      if (!denied.success) return null;
      const reason = denied.data.message?.trim() || null;
      return { ...output(), denied: { toolUseId: denied.data.tool_use_id, reason } };
    }
    case "local_command_output": {
      // Output of a slash command the user typed (/cost, /context): shown as a reply.
      const local = SystemLocalCommandOutputSchema.safeParse(message);
      if (!local.success || local.data.content.trim() === "") return output();
      return output([
        {
          type: "text.done",
          key: `local:${local.data.uuid}`,
          channel: "assistant",
          text: local.data.content,
        },
      ]);
    }
    default:
      return null;
  }
}
