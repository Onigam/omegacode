import { describe, expect, it } from "vitest";
import { attachmentFor, pathsFromText } from "./attachments";

describe("pathsFromText", () => {
  it("reads absolute paths, one per line", () => {
    expect(pathsFromText("/Users/you/a.png\n/Users/you/b.txt\n")).toEqual([
      "/Users/you/a.png",
      "/Users/you/b.txt",
    ]);
  });

  it("reads file URLs, home-relative paths, quoted and shell-escaped names", () => {
    expect(pathsFromText("file:///Users/you/My%20Notes/a.md")).toEqual([
      "/Users/you/My Notes/a.md",
    ]);
    expect(pathsFromText("~/Desktop/shot.png")).toEqual(["~/Desktop/shot.png"]);
    expect(pathsFromText("'/Users/you/My Notes/a.md'")).toEqual(["/Users/you/My Notes/a.md"]);
    expect(pathsFromText("/Users/you/My\\ Notes/a.md")).toEqual(["/Users/you/My Notes/a.md"]);
  });

  it("leaves ordinary text alone", () => {
    expect(pathsFromText("fix the /login route")).toBeNull();
    expect(pathsFromText("/Users/you/a.png\nand also this")).toBeNull();
    expect(pathsFromText("/")).toBeNull();
    expect(pathsFromText("")).toBeNull();
    expect(pathsFromText("src/auth.ts")).toBeNull();
  });
});

describe("attachmentFor", () => {
  it("classifies images by extension and everything else as a file", () => {
    expect(attachmentFor("/tmp/Shot.PNG")).toEqual({
      kind: "image",
      path: "/tmp/Shot.PNG",
      name: "Shot.PNG",
      mediaType: "image/png",
    });
    expect(attachmentFor("/repo/src/auth.ts")).toMatchObject({
      kind: "file",
      name: "auth.ts",
      mediaType: null,
    });
    expect(attachmentFor("/repo/Makefile")).toMatchObject({ kind: "file", name: "Makefile" });
  });
});
