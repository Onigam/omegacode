/** Claude API usage counters → `TokenUsage`. Pure. */
import type { TokenUsage } from "@omegacode/contracts";
import type { RawUsage } from "./message-schemas.ts";

/**
 * Later stream events of one request repeat only some counters (`message_delta` usually
 * carries just the output tokens), so fields absent from `next` keep their earlier value.
 */
export function mergeUsage(previous: RawUsage | null, next: RawUsage): RawUsage {
  return {
    input_tokens: next.input_tokens ?? previous?.input_tokens,
    output_tokens: next.output_tokens ?? previous?.output_tokens,
    cache_read_input_tokens: next.cache_read_input_tokens ?? previous?.cache_read_input_tokens,
    cache_creation_input_tokens:
      next.cache_creation_input_tokens ?? previous?.cache_creation_input_tokens,
  };
}

/** Tokens one request put in the context window: everything it read plus what it wrote. */
export function contextTokensOf(usage: RawUsage): number {
  return (
    count(usage.input_tokens) +
    count(usage.cache_read_input_tokens) +
    count(usage.cache_creation_input_tokens) +
    count(usage.output_tokens)
  );
}

export function toTokenUsage(
  usage: RawUsage,
  contextTokens: number | null,
  contextWindow: number | null,
): TokenUsage {
  return {
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    cacheReadTokens: count(usage.cache_read_input_tokens),
    cacheWriteTokens: count(usage.cache_creation_input_tokens),
    contextTokens,
    contextWindow: contextWindow !== null && contextWindow > 0 ? Math.floor(contextWindow) : null,
  };
}

function count(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
