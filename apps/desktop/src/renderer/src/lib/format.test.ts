import { describe, expect, it } from "vitest";
import { shortPath } from "./format";

describe("shortPath", () => {
  it.each([
    ["/Users/ada/dev/api", "~/dev/api"],
    ["/tmp/x", "/tmp/x"],
    [
      "/private/tmp/claude-501/some-very-long-generated-directory-name/workspaces/demo",
      "…/workspaces/demo",
    ],
    ["/Users/ada/a-rather-long-company-name/platform/services/billing", "…/services/billing"],
  ])("%s → %s", (path, expected) => {
    expect(shortPath(path)).toBe(expected);
  });
});
