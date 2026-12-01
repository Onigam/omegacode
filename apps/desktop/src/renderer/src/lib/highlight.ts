/**
 * Syntax highlighting with shiki, set up so that it can never touch the network or need
 * WebAssembly: the JavaScript regex engine, grammars bundled as local lazy chunks, and a
 * theme made of CSS variables that point at the design tokens. Everything is loaded on first
 * use and cached; callers render plain text until a result is ready.
 */
import type { HighlighterCore, LanguageRegistration, ThemedToken } from "shiki/core";

type GrammarModule = { default: LanguageRegistration[] };

/** Grammars shipped with the app. Each is its own chunk, fetched from the app bundle. */
const GRAMMARS: Record<string, () => Promise<GrammarModule>> = {
  bash: () => import("shiki/langs/bash.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
};

const ALIASES: Record<string, string> = {
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  shellscript: "bash",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  mts: "typescript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  yml: "yaml",
  md: "markdown",
  golang: "go",
  kt: "kotlin",
  docker: "dockerfile",
  jsonc: "json",
  "c++": "cpp",
  patch: "diff",
  svg: "xml",
};

const THEME = "omega";
/** Past this size highlighting costs more than it gives; the block stays plain. */
const MAX_HIGHLIGHT_LENGTH = 60_000;

export interface HighlightedLine {
  tokens: { content: string; color: string | undefined; italic: boolean }[];
}

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLanguages = new Map<string, Promise<void>>();
const cache = new Map<string, HighlightedLine[]>();
const CACHE_LIMIT = 200;

export function resolveLanguage(name: string | null): string | null {
  if (name === null) return null;
  const lower = name.toLowerCase();
  const resolved = ALIASES[lower] ?? lower;
  return Object.hasOwn(GRAMMARS, resolved) ? resolved : null;
}

function getHighlighter(): Promise<HighlighterCore> {
  highlighterPromise ??= (async () => {
    const [{ createHighlighterCore, createCssVariablesTheme }, { createJavaScriptRegexEngine }] =
      await Promise.all([import("shiki/core"), import("shiki/engine/javascript")]);
    return createHighlighterCore({
      themes: [createCssVariablesTheme({ name: THEME, variablePrefix: "--shiki-" })],
      langs: [],
      // `forgiving` skips the rare pattern the JS engine cannot express instead of throwing.
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  })();
  return highlighterPromise;
}

async function ensureLanguage(highlighter: HighlighterCore, language: string): Promise<void> {
  let loading = loadedLanguages.get(language);
  if (!loading) {
    const load = GRAMMARS[language];
    if (!load) return;
    loading = load().then((module) => highlighter.loadLanguage(...module.default));
    loadedLanguages.set(language, loading);
  }
  await loading;
}

function toLines(tokens: ThemedToken[][]): HighlightedLine[] {
  return tokens.map((line) => ({
    tokens: line.map((token) => ({
      content: token.content,
      color: token.color,
      // Bit 1 of shiki's FontStyle is italic.
      italic: ((token.fontStyle ?? 0) & 1) === 1,
    })),
  }));
}

/** A previous result for this exact code, if there is one. Synchronous, for first render. */
export function cachedHighlight(code: string, language: string): HighlightedLine[] | null {
  return cache.get(`${language}\u0000${code}`) ?? null;
}

/** Highlights code. Resolves to null when the language is unknown or anything goes wrong. */
export async function highlight(code: string, language: string): Promise<HighlightedLine[] | null> {
  if (code.length > MAX_HIGHLIGHT_LENGTH) return null;
  const key = `${language}\u0000${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const highlighter = await getHighlighter();
    await ensureLanguage(highlighter, language);
    const lines = toLines(highlighter.codeToTokensBase(code, { lang: language, theme: THEME }));
    if (cache.size >= CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, lines);
    return lines;
  } catch (error) {
    console.warn(`Could not highlight ${language} code.`, error);
    return null;
  }
}
