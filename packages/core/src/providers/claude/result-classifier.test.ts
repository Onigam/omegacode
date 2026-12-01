import { describe, expect, it } from "vitest";
import { type ResultMessage, ResultMessageSchema } from "./message-schemas.ts";
import { CONTEXT_FULL_MESSAGE, classifyResult } from "./result-classifier.ts";
import { resultError, resultSuccess } from "./test-fixtures.ts";

const parse = (message: unknown): ResultMessage => ResultMessageSchema.parse(message);
const plain = { hint: null, interruptRequested: false };

describe("classifyResult", () => {
  it("reports a clean success as completed", () => {
    expect(classifyResult(parse(resultSuccess()), plain)).toEqual({ status: "completed" });
  });

  it("treats success with is_error as a failure carrying the CLI's message", () => {
    const result = parse(
      resultSuccess({ is_error: true, result: "API Error: 500 Internal error" }),
    );
    expect(classifyResult(result, plain)).toEqual({
      status: "failed",
      cause: "provider_error",
      error: "API Error: 500 Internal error",
    });
  });

  it.each([429, 529])("treats success with API status %i as rate limited", (status) => {
    const result = parse(
      resultSuccess({ is_error: true, api_error_status: status, result: "Overloaded" }),
    );
    expect(classifyResult(result, plain)).toEqual({
      status: "failed",
      cause: "rate_limited",
      error: "Overloaded",
    });
  });

  it("treats a 429 as rate limited even when is_error is not set", () => {
    const outcome = classifyResult(parse(resultSuccess({ api_error_status: 429 })), plain);
    expect(outcome).toMatchObject({ status: "failed", cause: "rate_limited" });
  });

  it.each(["aborted_streaming", "aborted_tools"] as const)(
    "treats terminal_reason %s as an interruption, whatever the subtype",
    (reason) => {
      expect(classifyResult(parse(resultSuccess({ terminal_reason: reason })), plain)).toEqual({
        status: "interrupted",
      });
      expect(
        classifyResult(
          parse(resultError("error_during_execution", { terminal_reason: reason })),
          plain,
        ),
      ).toEqual({ status: "interrupted" });
    },
  );

  it("treats an execution error after interrupt() as an interruption", () => {
    const result = parse(resultError("error_during_execution"));
    expect(classifyResult(result, { hint: null, interruptRequested: true })).toEqual({
      status: "interrupted",
    });
  });

  it("does not turn a turn that completed anyway into an interruption", () => {
    const outcome = classifyResult(parse(resultSuccess()), {
      hint: null,
      interruptRequested: true,
    });
    expect(outcome).toEqual({ status: "completed" });
  });

  it.each(["prompt_too_long", "blocking_limit"] as const)(
    "maps terminal_reason %s to context_full with advice",
    (reason) => {
      const result = parse(resultSuccess({ is_error: true, terminal_reason: reason }));
      expect(classifyResult(result, plain)).toEqual({
        status: "failed",
        cause: "context_full",
        error: CONTEXT_FULL_MESSAGE,
      });
    },
  );

  it("recognises a too-long prompt from the CLI's text alone", () => {
    const result = parse(resultSuccess({ is_error: true, result: "Prompt is too long" }));
    expect(classifyResult(result, plain)).toMatchObject({ cause: "context_full" });
  });

  it("reads blocking_limit as a usage limit when the API said rate limit", () => {
    const result = parse(
      resultSuccess({ is_error: true, terminal_reason: "blocking_limit", result: "" }),
    );
    const hint = { cause: "rate_limited" as const, text: "Usage limit reached · resets 3pm" };
    expect(classifyResult(result, { hint, interruptRequested: false })).toEqual({
      status: "failed",
      cause: "rate_limited",
      error: "Usage limit reached · resets 3pm",
    });
  });

  it("maps an authentication failure to auth_required", () => {
    const result = parse(
      resultSuccess({ is_error: true, result: "Invalid API key · Please run /login" }),
    );
    const hint = { cause: "auth_required" as const, text: "Invalid API key · Please run /login" };
    expect(classifyResult(result, { hint, interruptRequested: false })).toEqual({
      status: "failed",
      cause: "auth_required",
      error: "Invalid API key · Please run /login",
    });
  });

  it("explains error subtypes that carry no message", () => {
    expect(classifyResult(parse(resultError("error_max_turns")), plain)).toEqual({
      status: "failed",
      cause: "provider_error",
      error: "Claude stopped after reaching the maximum number of steps for one turn.",
    });
  });

  it("prefers the CLI's own error lines", () => {
    const result = parse(
      resultError("error_during_execution", { errors: ["Tool crashed", "Details"] }),
    );
    expect(classifyResult(result, plain)).toEqual({
      status: "failed",
      cause: "provider_error",
      error: "Tool crashed\nDetails",
    });
  });

  it("fails on a terminal reason even when the envelope says success", () => {
    const result = parse(resultSuccess({ terminal_reason: "model_error" }));
    expect(classifyResult(result, plain)).toEqual({
      status: "failed",
      cause: "provider_error",
      error: "Claude stopped: the model returned an error.",
    });
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty"])(
    "does not read a terminal reason or subtype named %s off the prototype",
    (name) => {
      // An unknown terminal reason on a success is not a failure.
      expect(classifyResult(parse({ ...resultSuccess(), terminal_reason: name }), plain)).toEqual({
        status: "completed",
      });
      // An unknown error subtype gets the generic message, never an inherited function.
      expect(
        classifyResult(parse({ type: "result", subtype: name, is_error: true }), plain),
      ).toEqual({
        status: "failed",
        cause: "provider_error",
        error: "Claude Code reported an error.",
      });
      expect(
        classifyResult(
          parse({ type: "result", subtype: "error_x", is_error: true, terminal_reason: name }),
          plain,
        ),
      ).toEqual({
        status: "failed",
        cause: "provider_error",
        error: "Claude Code reported an error.",
      });
    },
  );

  it("still ends the turn when the result is unreadable", () => {
    const result = parse({ type: "result", subtype: 7, usage: "nope" });
    expect(classifyResult(result, plain)).toMatchObject({
      status: "failed",
      cause: "provider_error",
    });
  });
});
