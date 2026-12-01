/**
 * Attachments are references to files on disk (the contract never carries file bytes), so
 * attaching means turning a path into an `Attachment`. Pure helpers.
 */
import type { Attachment } from "@omegacode/contracts";

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  svg: "image/svg+xml",
};

function fromFileUrl(value: string): string | null {
  if (!value.startsWith("file://")) return null;
  try {
    return decodeURIComponent(new URL(value).pathname);
  } catch {
    return null;
  }
}

function toPath(line: string): string | null {
  // Finder's "Copy as Pathname" may quote or escape spaces; shells paste the same way.
  const unquoted = line
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2")
    .replace(/\\ /g, " ");
  const fromUrl = fromFileUrl(unquoted);
  if (fromUrl !== null) return fromUrl;
  return /^(\/|~\/)\S/.test(unquoted) ? unquoted : null;
}

/**
 * The paths in a pasted or dropped text, when the text is nothing but paths: one absolute
 * path or `file://` URL per line. Null otherwise, so ordinary text pastes as text.
 */
export function pathsFromText(text: string): string[] | null {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.startsWith("#"));
  if (lines.length === 0) return null;
  const paths: string[] = [];
  for (const line of lines) {
    const path = toPath(line);
    // A path with no file name (`/` alone) or a sentence that merely starts with a slash
    // is not an attachment.
    if (path === null || path.endsWith("/") || /\s{2,}/.test(path)) return null;
    paths.push(path);
  }
  return paths;
}

export function attachmentFor(path: string): Attachment {
  const name = path.split("/").filter(Boolean).at(-1) ?? path;
  const extension = name.includes(".") ? (name.split(".").at(-1)?.toLowerCase() ?? "") : "";
  const mediaType = IMAGE_TYPES[extension] ?? null;
  return { kind: mediaType === null ? "file" : "image", path, name, mediaType };
}
