import { describe, expect, it } from "vitest";
import { completionAt, insertMention, mentionSegments } from "./completion";

describe("completionAt", () => {
  it("finds a mention at the start of a word", () => {
    expect(completionAt("look at @src/au", 15)).toEqual({
      kind: "mention",
      query: "src/au",
      start: 8,
      end: 15,
    });
    expect(completionAt("@", 1)).toEqual({ kind: "mention", query: "", start: 0, end: 1 });
  });

  it("ignores an @ inside a word and a mention the caret has left", () => {
    expect(completionAt("mail me@example", 15)).toBeNull();
    expect(completionAt("@src/auth.ts and", 16)).toBeNull();
  });

  it("finds a slash command only at the very start of the message", () => {
    expect(completionAt("/mo", 3)).toEqual({ kind: "slash", query: "mo", start: 0, end: 3 });
    expect(completionAt("fix /login", 10)).toBeNull();
    expect(completionAt("/model now", 10)).toBeNull();
  });
});

describe("insertMention", () => {
  it("replaces the token and puts the caret after the inserted path", () => {
    const completion = completionAt("see @au please", 7);
    if (!completion) throw new Error("expected a completion");
    expect(insertMention("see @au please", completion, "src/auth.ts")).toEqual({
      text: "see @src/auth.ts  please",
      caret: 17,
    });
  });
});

describe("mentionSegments", () => {
  it("separates mentions from the text around them", () => {
    expect(mentionSegments("see @src/auth.ts and @README.md now")).toEqual([
      { text: "see ", mention: false },
      { text: "@src/auth.ts", mention: true },
      { text: " and ", mention: false },
      { text: "@README.md", mention: true },
      { text: " now", mention: false },
    ]);
  });

  it("does not treat an e-mail address or a bare @ as a mention", () => {
    expect(mentionSegments("mail me@example.com or @ later")).toEqual([
      { text: "mail me@example.com or @ later", mention: false },
    ]);
    expect(mentionSegments("")).toEqual([]);
  });
});
