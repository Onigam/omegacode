/**
 * The slice of `@anthropic-ai/claude-agent-sdk` this adapter uses, as a narrow structural
 * interface. The real `query` satisfies it; tests pass a scripted fake so nothing is spawned.
 *
 * Messages coming out of a query are typed `unknown` on purpose: they are external input and
 * are narrowed with zod in `message-schemas.ts`, never trusted by cast.
 */
import type {
  EffortLevel,
  Options,
  SDKUserMessage,
  PermissionMode as SdkPermissionMode,
} from "@anthropic-ai/claude-agent-sdk";

export type {
  CanUseTool,
  EffortLevel,
  Options as SdkOptions,
  PermissionMode as SdkPermissionMode,
  PermissionResult,
  PermissionUpdate,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";

export interface ClaudeQuery extends AsyncIterable<unknown> {
  interrupt(): Promise<unknown>;
  setPermissionMode(mode: SdkPermissionMode): Promise<unknown>;
  setModel(model?: string): Promise<void>;
  applyFlagSettings(settings: { effortLevel: EffortLevel | null }): Promise<void>;
  initializationResult(): Promise<unknown>;
  close(): void;
}

export type ClaudeQueryFn = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => ClaudeQuery;
