/**
 * Command output kept on a tool call item is bounded: a build log of hundreds of megabytes
 * must not end up in memory, in SQLite and in every thread snapshot. The tail is what people
 * read (the error is at the end), so the head is what goes.
 *
 * This lives in contracts because it is part of what `item.output_delta` means: the engine
 * and every cache of its state must apply the same bound to hold the same text.
 */
import { COMMAND_OUTPUT_LIMIT } from "./domain.ts";

export interface CappedOutput {
  output: string;
  /** True when something was cut off the front. */
  truncated: boolean;
}

const isLowSurrogate = (codeUnit: number) => codeUnit >= 0xdc00 && codeUnit <= 0xdfff;

export function capOutput(output: string, max: number = COMMAND_OUTPUT_LIMIT): CappedOutput {
  if (output.length <= max) return { output, truncated: false };
  let start = output.length - max;
  // Do not start in the middle of a surrogate pair: half a character is not valid text.
  if (isLowSurrogate(output.charCodeAt(start))) start += 1;
  return { output: output.slice(start), truncated: true };
}

export function appendCapped(
  current: string,
  delta: string,
  max: number = COMMAND_OUTPUT_LIMIT,
): CappedOutput {
  return capOutput(current + delta, max);
}
