/**
 * A small fuzzy ranker for file paths, for @-mentions. A path matches when the query's
 * characters appear in it in order. Among matches, what people usually mean wins: the file
 * name over its folders, unbroken runs over scattered letters, starts of words over middles.
 */

const BASENAME_BONUS = 40;
const SUBSTRING_BONUS = 60;
const START_BONUS = 30;
const BOUNDARY_BONUS = 12;
const CONSECUTIVE_BONUS = 6;

const isBoundary = (text: string, index: number) =>
  index === 0 || "/-_. ".includes(text.charAt(index - 1));

/** Scores `query` against `text`; both lower-cased. Null when it is not a subsequence. */
function score(text: string, query: string): number | null {
  const at = text.indexOf(query);
  if (at >= 0) {
    // An unbroken occurrence beats any scattered match of the same letters.
    const position = at === 0 ? START_BONUS : isBoundary(text, at) ? BOUNDARY_BONUS : 0;
    return SUBSTRING_BONUS + query.length * CONSECUTIVE_BONUS + position;
  }
  let total = 0;
  let from = 0;
  let previous = -2;
  for (const character of query) {
    const index = text.indexOf(character, from);
    if (index < 0) return null;
    total += 1;
    if (index === previous + 1) total += CONSECUTIVE_BONUS;
    if (isBoundary(text, index)) total += BOUNDARY_BONUS;
    previous = index;
    from = index + 1;
  }
  return total;
}

/** Higher is better; null when the path does not match at all. */
export function scorePath(path: string, query: string): number | null {
  const lowerPath = path.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const whole = score(lowerPath, lowerQuery);
  if (whole === null) return null;
  // A query with a slash describes a location, not a file name.
  const inName = lowerQuery.includes("/")
    ? null
    : score(lowerPath.slice(lowerPath.lastIndexOf("/") + 1), lowerQuery);
  const best = inName === null ? whole : Math.max(whole, inName + BASENAME_BONUS);
  // Among equals, the shorter path is the less surprising answer.
  return best - path.length / 1000;
}

const depth = (path: string) => path.split("/").length;

/** The best `limit` matches, best first. An empty query lists the shallowest files. */
export function rankFiles(paths: readonly string[], query: string, limit: number): string[] {
  const trimmed = query.trim();
  if (trimmed === "") {
    return [...paths].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b)).slice(0, limit);
  }
  const matches: { path: string; score: number }[] = [];
  for (const path of paths) {
    const value = scorePath(path, trimmed);
    if (value !== null) matches.push({ path, score: value });
  }
  matches.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return matches.slice(0, limit).map((match) => match.path);
}
