export const DEFAULT_THREAD_TITLE = "New thread";

const MAX_TITLE_LENGTH = 60;

/**
 * A thread title from the user's first message: its first non-blank line, whitespace
 * collapsed, cut to 60 characters with an ellipsis. Null when there is no text to use
 * (a message that is only attachments). Deliberately not a model call.
 */
export function titleFromMessage(text: string): string | null {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== "");
  if (firstLine === undefined) return null;
  // By code point, so the cut never splits an emoji or other astral character.
  const characters = Array.from(firstLine.trim().replace(/\s+/g, " "));
  if (characters.length <= MAX_TITLE_LENGTH) return characters.join("");
  return `${characters
    .slice(0, MAX_TITLE_LENGTH - 1)
    .join("")
    .trimEnd()}…`;
}
