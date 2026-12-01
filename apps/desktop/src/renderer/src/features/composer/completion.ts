/** Detects an `@file` mention or a leading `/command` at the caret. Pure. */

export type Completion =
  | { kind: "mention"; query: string; start: number; end: number }
  | { kind: "slash"; query: string; start: number; end: number };

/**
 * What the user is completing at `caret`, if anything. A mention is `@` at the start of a
 * word with no whitespace up to the caret; a slash command is `/` as the very first
 * character of the message, likewise unbroken.
 */
export function completionAt(text: string, caret: number): Completion | null {
  const before = text.slice(0, caret);
  const slash = before.match(/^\/([\w-]*)$/);
  if (slash) return { kind: "slash", query: slash[1] ?? "", start: 0, end: caret };
  const mention = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (mention) {
    const query = mention[1] ?? "";
    return { kind: "mention", query, start: caret - query.length - 1, end: caret };
  }
  return null;
}

/** Replaces the completion token with `@path ` and reports where the caret should go. */
export function insertMention(
  text: string,
  completion: Completion,
  path: string,
): { text: string; caret: number } {
  const inserted = `@${path} `;
  return {
    text: text.slice(0, completion.start) + inserted + text.slice(completion.end),
    caret: completion.start + inserted.length,
  };
}

/** A stretch of the draft: plain text, or an `@path` mention. */
export interface DraftSegment {
  text: string;
  mention: boolean;
}

/** Splits a draft at its `@path` mentions, for drawing them as chips behind the text. */
export function mentionSegments(text: string): DraftSegment[] {
  const segments: DraftSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(/(?<=^|\s)@[^\s@]+/g)) {
    if (match.index > last) segments.push({ text: text.slice(last, match.index), mention: false });
    segments.push({ text: match[0], mention: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), mention: false });
  return segments;
}
