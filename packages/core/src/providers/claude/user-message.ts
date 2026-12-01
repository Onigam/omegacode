/**
 * A turn's input → the SDK user message. Images travel as base64 blocks, read from disk at
 * send time; other files are only named, and Claude reads them with its own tools.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Attachment } from "@omegacode/contracts";
import type { TurnInput } from "../port.ts";
import type { SDKUserMessage } from "./sdk.ts";

/** The API's per-image limit; a larger file is skipped rather than failing the whole turn. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

const IMAGE_TYPE_BY_EXTENSION: ReadonlyMap<string, ImageType> = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
]);

export interface AttachmentFiles {
  /** Size in bytes. Rejects when the file cannot be read. */
  size(filePath: string): Promise<number>;
  read(filePath: string): Promise<Buffer>;
}

export const systemAttachmentFiles: AttachmentFiles = {
  size: async (filePath) => (await stat(filePath)).size,
  read: (filePath) => readFile(filePath),
};

export interface BuiltUserMessage {
  message: SDKUserMessage;
  /** One sentence per attachment that was left out, to show the user. */
  skipped: string[];
}

export async function buildUserMessage(
  input: TurnInput,
  files: AttachmentFiles,
): Promise<BuiltUserMessage> {
  const skipped: string[] = [];
  const images: Array<{ mediaType: ImageType; data: string }> = [];
  const fileLines: string[] = [];

  for (const attachment of input.attachments) {
    if (attachment.kind !== "image") {
      fileLines.push(`Attached file: ${attachment.path}`);
      continue;
    }
    const mediaType = imageTypeOf(attachment);
    if (mediaType === null) {
      skipped.push(
        `Skipped "${attachment.name}": only PNG, JPEG, GIF and WebP images can be sent.`,
      );
      continue;
    }
    try {
      if ((await files.size(attachment.path)) > MAX_IMAGE_BYTES) {
        skipped.push(`Skipped "${attachment.name}": images larger than 5 MB cannot be sent.`);
        continue;
      }
      const data = (await files.read(attachment.path)).toString("base64");
      images.push({ mediaType, data });
    } catch {
      skipped.push(`Skipped "${attachment.name}": the file could not be read.`);
    }
  }

  const text = [input.text, fileLines.join("\n")].filter((part) => part !== "").join("\n\n");
  return {
    skipped,
    message: {
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content:
          images.length === 0
            ? text
            : [
                ...images.map((image) => ({
                  type: "image" as const,
                  source: {
                    type: "base64" as const,
                    media_type: image.mediaType,
                    data: image.data,
                  },
                })),
                ...(text === "" ? [] : [{ type: "text" as const, text }]),
              ],
      },
    },
  };
}

function imageTypeOf(attachment: Attachment): ImageType | null {
  const declared = IMAGE_TYPES.find((type) => type === attachment.mediaType);
  if (declared) return declared;
  return IMAGE_TYPE_BY_EXTENSION.get(path.extname(attachment.path).toLowerCase()) ?? null;
}
