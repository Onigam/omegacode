import { describe, expect, test } from "vitest";
import { turnEndNotices } from "./turn-notices.ts";

describe("turnEndNotices", () => {
  test("a completed turn needs no notice", () => {
    expect(turnEndNotices({ status: "completed" }, 0)).toEqual([]);
  });

  test.each([
    ["auth_required", "auth_required"],
    ["rate_limited", "rate_limited"],
    ["context_full", "provider_error"],
    ["provider_error", "provider_error"],
  ] as const)("a turn failed by %s gets an error notice coded %s", (cause, code) => {
    expect(turnEndNotices({ status: "failed", error: "It broke.", cause }, 0)).toEqual([
      { level: "error", code, text: "It broke." },
    ]);
  });

  test("an interrupted turn says so, and how many queued messages went with it", () => {
    expect(turnEndNotices({ status: "interrupted" }, 0)).toEqual([
      { level: "info", code: "interrupted", text: "Interrupted." },
    ]);
    expect(turnEndNotices({ status: "interrupted" }, 1)[0]?.text).toBe(
      "Interrupted. 1 queued message was discarded.",
    );
    expect(turnEndNotices({ status: "interrupted" }, 3)[0]?.text).toBe(
      "Interrupted. 3 queued messages were discarded.",
    );
  });

  test("discarded messages are reported even when the turn ended another way", () => {
    expect(turnEndNotices({ status: "completed" }, 2)).toEqual([
      { level: "info", code: "interrupted", text: "2 queued messages were discarded." },
    ]);
    expect(
      turnEndNotices({ status: "failed", error: "Nope.", cause: "provider_error" }, 1),
    ).toHaveLength(2);
  });
});
