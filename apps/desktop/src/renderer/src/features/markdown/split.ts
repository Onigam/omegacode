/**
 * Splits markdown into top-level blocks so each can be rendered and memoised on its own:
 * while text streams in, only the last block changes and only it re-renders.
 *
 * A boundary is a blank line outside a code fence. Blocks that must be parsed together are
 * kept together: a list with blank lines between its items (or it would restart numbering),
 * and anything indented under the previous block.
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])\s/;

function startsList(block: string): boolean {
  return LIST_ITEM.test(block);
}

export function splitMarkdownBlocks(source: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  let pendingBlank = false;

  const push = () => {
    if (current.length > 0) blocks.push(current.join("\n"));
    current = [];
  };

  for (const line of source.split("\n")) {
    const marker = line.match(FENCE)?.[1];
    if (fence !== null) {
      current.push(line);
      // A fence closes with the same character, at least as long as it opened.
      if (marker?.startsWith(fence) && line.trim() === marker) fence = null;
      continue;
    }

    if (line.trim() === "") {
      if (current.length > 0) pendingBlank = true;
      continue;
    }

    if (pendingBlank) {
      pendingBlank = false;
      const first = current[0] ?? "";
      const continuesList = startsList(first) && (LIST_ITEM.test(line) || /^\s/.test(line));
      if (continuesList) current.push("");
      else push();
    }

    if (marker !== undefined) fence = marker;
    current.push(line);
  }
  push();
  return blocks;
}
