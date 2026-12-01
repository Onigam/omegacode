/**
 * zod schemas for the SDK messages this adapter reads. They describe only the fields we
 * use and tolerate everything else: Claude Code adds message types and fields often, and
 * an unknown shape must be ignored, never thrown on.
 *
 * Field names follow `sdk.d.ts` of @anthropic-ai/claude-agent-sdk 0.3.333.
 */
import { z } from "zod";

/** An optional field that is dropped, not fatal, when it has an unexpected shape. */
function lenient<T extends z.ZodType>(schema: T) {
  return schema.optional().catch(undefined);
}

export const UsageSchema = z.object({
  input_tokens: lenient(z.number()),
  output_tokens: lenient(z.number()),
  cache_read_input_tokens: lenient(z.number()),
  cache_creation_input_tokens: lenient(z.number()),
});
export type RawUsage = z.infer<typeof UsageSchema>;

const parentToolUseId = lenient(z.string().nullable());

/** The envelope every message shares; `subtype` only exists on some types. */
export const EnvelopeSchema = z.object({
  type: z.string(),
  subtype: lenient(z.string()),
});

// ── Content blocks ───────────────────────────────────────────────────────────

const ContentBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("thinking"), thinking: z.string() }),
  z.object({
    type: z.literal("tool_use"),
    id: z.string(),
    name: z.string(),
    input: z.record(z.string(), z.unknown()).catch({}),
  }),
  z.object({
    type: z.literal("tool_result"),
    tool_use_id: z.string(),
    // Explicitly optional: zod 4 rejects a missing key for a bare `unknown`.
    content: z.unknown().optional(),
    is_error: lenient(z.boolean().nullable()),
  }),
]);
export type ContentBlock = z.infer<typeof ContentBlockSchema>;

/** Known blocks of a message's content, in order; unknown block types are skipped. */
export function parseContentBlocks(content: unknown): ContentBlock[] {
  if (!Array.isArray(content)) return [];
  const blocks: ContentBlock[] = [];
  for (const candidate of content) {
    const parsed = ContentBlockSchema.safeParse(candidate);
    if (parsed.success) blocks.push(parsed.data);
  }
  return blocks;
}

// ── Messages ─────────────────────────────────────────────────────────────────

/**
 * On the first reply frames of a turn the CLI names the user message (by the uuid we
 * stamped on it) that the turn answers, and every message folded into the turn since.
 */
export const ReplyStampSchema = z.object({
  user_message_uuid: lenient(z.string()),
  user_message_uuids: lenient(z.array(z.string())),
});

export const AssistantMessageSchema = z.object({
  type: z.literal("assistant"),
  uuid: lenient(z.string()),
  parent_tool_use_id: parentToolUseId,
  error: lenient(z.string()),
  message: z.object({
    id: z.string(),
    model: lenient(z.string()),
    content: z.unknown(),
  }),
});
export type AssistantMessage = z.infer<typeof AssistantMessageSchema>;

export const UserMessageSchema = z.object({
  type: z.literal("user"),
  parent_tool_use_id: parentToolUseId,
  isReplay: lenient(z.boolean()),
  message: z.object({ content: z.unknown() }),
  tool_use_result: z.unknown().optional(),
});

export const StreamEventMessageSchema = z.object({
  type: z.literal("stream_event"),
  parent_tool_use_id: parentToolUseId,
  event: z.unknown(),
});

const BlockPayloadSchema = z.object({
  type: z.string(),
  text: lenient(z.string()),
  thinking: lenient(z.string()),
});

/** The Messages API streaming events we act on; any other event type fails to parse. */
export const StreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("message_start"),
    message: z.object({
      id: z.string(),
      model: lenient(z.string()),
      usage: lenient(UsageSchema),
    }),
  }),
  z.object({
    type: z.literal("content_block_start"),
    index: z.number(),
    content_block: BlockPayloadSchema,
  }),
  z.object({
    type: z.literal("content_block_delta"),
    index: z.number(),
    delta: BlockPayloadSchema,
  }),
  z.object({ type: z.literal("content_block_stop"), index: z.number() }),
  z.object({ type: z.literal("message_delta"), usage: lenient(UsageSchema) }),
]);

export const ResultMessageSchema = z.object({
  type: z.literal("result"),
  subtype: z.string().catch("unknown"),
  is_error: lenient(z.boolean()),
  api_error_status: lenient(z.number().nullable()),
  /** Final text on `success`; the CLI's error text when `is_error` is set. */
  result: lenient(z.string()),
  /** Present on the `error_*` subtypes. */
  errors: lenient(z.array(z.string())),
  terminal_reason: lenient(z.string()),
  /**
   * Provenance of the prompt that started the turn (`SDKMessageOrigin`). Absent for a
   * message we pushed, and on CLIs that predate it.
   */
  origin: lenient(z.object({ kind: z.string() })),
  usage: lenient(UsageSchema),
  modelUsage: lenient(z.record(z.string(), z.object({ contextWindow: lenient(z.number()) }))),
});
export type ResultMessage = z.infer<typeof ResultMessageSchema>;

export const SystemInitSchema = z.object({
  session_id: z.string().min(1),
  model: lenient(z.string()),
});

export const SystemStatusSchema = z.object({
  status: lenient(z.string().nullable()),
  compact_result: lenient(z.string()),
  compact_error: lenient(z.string()),
});

export const SystemApiRetrySchema = z.object({
  attempt: lenient(z.number()),
  max_retries: lenient(z.number()),
  error_status: lenient(z.number().nullable()),
  error: lenient(z.string()),
});

export const SystemPermissionDeniedSchema = z.object({
  tool_use_id: z.string(),
  message: lenient(z.string()),
});

export const SystemLocalCommandOutputSchema = z.object({
  uuid: z.string(),
  content: z.string(),
});

export const AuthStatusSchema = z.object({
  error: lenient(z.string()),
});

// ── Structured tool results (`tool_use_result` on user messages) ─────────────

const PatchHunkSchema = z.object({
  oldStart: z.number(),
  oldLines: z.number(),
  newStart: z.number(),
  newLines: z.number(),
  lines: z.array(z.string()),
});

/** `FileEditOutput` / `FileWriteOutput` in sdk-tools.d.ts. */
export const EditResultSchema = z.object({
  type: lenient(z.string()),
  structuredPatch: z.array(PatchHunkSchema),
});

/** `BashOutput` in sdk-tools.d.ts. */
export const BashResultSchema = z.object({
  stdout: z.string(),
  stderr: lenient(z.string()),
  interrupted: lenient(z.boolean()),
  backgroundTaskId: lenient(z.string()),
});

/** `GrepOutput` / `GlobOutput` in sdk-tools.d.ts. */
export const SearchResultSchema = z.object({
  mode: lenient(z.string()),
  numFiles: lenient(z.number()),
  numLines: lenient(z.number()),
  numMatches: lenient(z.number()),
  totalMatches: lenient(z.number()),
});

// ── Initialization (probe) ───────────────────────────────────────────────────

/**
 * `SDKControlInitializeResponse`. Account identity (email, organisation) is reduced to
 * "is there one" here, at the parse, so it cannot travel any further into the app.
 */
export const InitializationSchema = z.object({
  models: lenient(
    z.array(
      z.object({
        value: z.string().min(1),
        displayName: lenient(z.string()),
        description: lenient(z.string()),
        supportsEffort: lenient(z.boolean()),
      }),
    ),
  ),
  account: lenient(
    z.object({
      email: lenient(z.string().transform((value) => value !== "")),
      subscriptionType: lenient(z.string().transform((value) => value !== "")),
      tokenSource: lenient(z.string()),
      apiKeySource: lenient(z.string()),
      apiProvider: lenient(z.string()),
    }),
  ),
});
export type Initialization = z.infer<typeof InitializationSchema>;
