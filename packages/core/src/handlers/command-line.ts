/**
 * Splits a command the user typed in Settings into words, the way a shell would for the
 * simple cases: whitespace separates, quotes group, a backslash keeps the next character.
 * Nothing is expanded (`$VAR`, `~`, globs, backticks are ordinary text) and nothing is ever
 * run through a shell: the words become an argv.
 *
 * - `'…'` is literal.
 * - `"…"` is literal except `\"` and `\\`.
 * - A quote left open runs to the end of the text, rather than dropping what follows it.
 */
export function splitCommandLine(text: string): string[] {
  const words: string[] = [];
  let word = "";
  // Distinguishes an empty quoted word (`""`) from no word at all.
  let started = false;
  let quote: '"' | "'" | null = null;

  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    const next = text.charAt(index + 1);
    if (quote === "'") {
      if (char === "'") quote = null;
      else word += char;
    } else if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === "\\" && (next === '"' || next === "\\")) {
        word += next;
        index += 1;
      } else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === "\\" && next !== "") {
      word += next;
      started = true;
      index += 1;
    } else if (/\s/.test(char)) {
      if (started) words.push(word);
      word = "";
      started = false;
    } else {
      word += char;
      started = true;
    }
  }
  if (started) words.push(word);
  return words;
}
