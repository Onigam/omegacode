/**
 * Command output kept on a tool call item is bounded: a build log of hundreds of megabytes
 * must not end up in memory, in SQLite and in every thread snapshot. The tail is what people
 * read (the error is at the end), so the head is what goes.
 */

/** In UTF-16 code units, i.e. about 256 KB for mostly-ASCII output. */
export const MAX_COMMAND_OUTPUT_LENGTH = 256 * 1024;

export interface CappedOutput {
  output: string;
  /** True when something was cut off the front. */
  truncated: boolean;
}

const isLowSurrogate = (codeUnit: number) => codeUnit >= 0xdc00 && codeUnit <= 0xdfff;

export function capOutput(output: string, max: number = MAX_COMMAND_OUTPUT_LENGTH): CappedOutput {
  if (output.length <= max) return { output, truncated: false };
  let start = output.length - max;
  // Do not start in the middle of a surrogate pair: half a character is not valid text.
  if (isLowSurrogate(output.charCodeAt(start))) start += 1;
  return { output: output.slice(start), truncated: true };
}

export function appendCapped(
  current: string,
  delta: string,
  max: number = MAX_COMMAND_OUTPUT_LENGTH,
): CappedOutput {
  return capOutput(current + delta, max);
}
