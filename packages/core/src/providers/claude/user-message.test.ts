import { describe, expect, it } from "vitest";
import { buildUserMessage, MAX_IMAGE_BYTES } from "./user-message.ts";

describe("user message", () => {
  const files = (sizes: Record<string, number>) => ({
    size: (filePath: string) => {
      const size = sizes[filePath];
      return size === undefined ? Promise.reject(new Error("ENOENT")) : Promise.resolve(size);
    },
    read: (filePath: string) => Promise.resolve(Buffer.from(`bytes of ${filePath}`)),
  });

  it("sends plain text as a plain string", async () => {
    const built = await buildUserMessage({ text: "hello", attachments: [] }, files({}));
    expect(built).toEqual({
      skipped: [],
      message: {
        type: "user",
        parent_tool_use_id: null,
        message: { role: "user", content: "hello" },
      },
    });
  });

  it("sends images as base64 blocks and names other files in the text", async () => {
    const built = await buildUserMessage(
      {
        text: "What is this?",
        attachments: [
          { kind: "image", path: "/shots/a.png", name: "a.png", mediaType: "image/png" },
          { kind: "image", path: "/shots/b.JPG", name: "b.JPG", mediaType: null },
          { kind: "file", path: "/repo/notes.md", name: "notes.md", mediaType: "text/markdown" },
        ],
      },
      files({ "/shots/a.png": 10, "/shots/b.JPG": 10 }),
    );
    expect(built.skipped).toEqual([]);
    expect(built.message.message.content).toEqual([
      {
        type: "image",
        source: {
          type: "base64",
          media_type: "image/png",
          data: Buffer.from("bytes of /shots/a.png").toString("base64"),
        },
      },
      {
        type: "image",
        source: {
          type: "base64",
          media_type: "image/jpeg",
          data: Buffer.from("bytes of /shots/b.JPG").toString("base64"),
        },
      },
      { type: "text", text: "What is this?\n\nAttached file: /repo/notes.md" },
    ]);
  });

  it("skips images that are too large, unreadable or of an unsupported type, and says so", async () => {
    const built = await buildUserMessage(
      {
        text: "look",
        attachments: [
          { kind: "image", path: "/big.png", name: "big.png", mediaType: "image/png" },
          { kind: "image", path: "/gone.png", name: "gone.png", mediaType: "image/png" },
          { kind: "image", path: "/vector.svg", name: "vector.svg", mediaType: "image/svg+xml" },
        ],
      },
      files({ "/big.png": MAX_IMAGE_BYTES + 1 }),
    );
    expect(built.message.message.content).toBe("look");
    expect(built.skipped).toEqual([
      'Skipped "big.png": images larger than 5 MB cannot be sent.',
      'Skipped "gone.png": the file could not be read.',
      'Skipped "vector.svg": only PNG, JPEG, GIF and WebP images can be sent.',
    ]);
  });
});
