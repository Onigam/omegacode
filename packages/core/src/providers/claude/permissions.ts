/**
 * The SDK's `canUseTool` callback and the bookkeeping of requests waiting for the user.
 *
 * Claude Code calls `canUseTool` whenever a tool needs a decision it cannot make from its
 * own rules. Three kinds reach the user: a question (`AskUserQuestion`), a plan to approve
 * (`ExitPlanMode`) and an ordinary approval. Each becomes a `request.opened` event and a
 * promise that `respond` — or a withdrawal — settles.
 */
import type { PermissionMode, Question } from "@omegacode/contracts";
import { z } from "zod";
import type { ProviderEvent, ProviderRequest, ProviderResponse } from "../port.ts";
import { toSdkPermissionMode } from "./options.ts";
import { alwaysAllowUpdates, describeAlwaysAllow, modeSetBy } from "./permission-rules.ts";
import type { CanUseTool, PermissionResult, PermissionUpdate } from "./sdk.ts";
import { type ToolInput, toolDetailFor } from "./tool-detail.ts";

export interface PermissionBrokerDeps {
  emit(event: ProviderEvent): void;
  /**
   * Whether a request can reach the user now: the session is open and a turn is running
   * (the user's, or one Claude Code started and the session announced). Otherwise the call
   * is refused at once — the engine drops requests that belong to no turn, and an
   * unanswered one would block the CLI for good.
   */
  canAsk(): boolean;
  /**
   * Resolves once messages already read from the CLI have been mapped, so the tool call a
   * request is about is normally in the timeline before the request points at it.
   */
  settle(): Promise<void>;
  /** Announces the tool call if no message has done so yet. */
  announceTool(toolUseId: string, toolName: string, input: ToolInput): void;
  /** Called when a tool call is refused, with the reason given to the agent. */
  onDenied(toolUseId: string, reason: string | null): void;
  /** Whether the running CLI can be switched to this mode without a restart. */
  canSwitchModeLive(mode: PermissionMode): boolean;
}

/** What the session still has to do after a response was delivered. */
export type RespondEffect =
  | { type: "none" }
  /** A plan was approved: the session continues in `mode`. */
  | { type: "plan_approved"; mode: PermissionMode }
  /** An accepted "always allow" switched the CLI to `mode`. */
  | { type: "mode_switched"; mode: PermissionMode };

export interface PermissionBroker {
  readonly canUseTool: CanUseTool;
  /** Delivers the user's answer. Throws when the key is unknown or the answer's kind is wrong. */
  respond(requestKey: string, response: ProviderResponse): RespondEffect;
  /** Withdraws every pending request, refusing each with `message`. */
  withdrawAll(message: string): void;
}

interface Pending {
  request: ProviderRequest;
  toolUseId: string;
  input: Record<string, unknown>;
  /**
   * What "always allow" applies if the user picks it; null when the request did not offer
   * it, and an `allow_always` answer is then no more than an `allow_once`.
   */
  alwaysAllow: readonly PermissionUpdate[] | null;
  settle(result: PermissionResult): void;
}

const MISSING_PLAN_TEXT =
  "Claude finished planning but did not attach the plan. See its last message.";
const DENIED_MESSAGE = "The user denied this action.";
const UNATTENDED_MESSAGE = "Nobody is available to approve this right now.";

const QuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        header: z.string().optional().catch(undefined),
        options: z
          .array(
            z.object({ label: z.string(), description: z.string().optional().catch(undefined) }),
          )
          .catch([]),
        multiSelect: z.boolean().catch(false),
      }),
    )
    .min(1),
});

export function createPermissionBroker(deps: PermissionBrokerDeps): PermissionBroker {
  const pending = new Map<string, Pending>();
  let counter = 0;

  const describe = (
    toolName: string,
    input: Record<string, unknown>,
    context: Parameters<CanUseTool>[2],
  ): Pick<Pending, "request" | "alwaysAllow"> => {
    const toolKey = context.toolUseID;
    if (toolName === "AskUserQuestion") {
      const parsed = QuestionsSchema.safeParse(input);
      if (parsed.success) {
        const questions: Question[] = parsed.data.questions.map((question) => ({
          header: question.header?.trim() || null,
          question: question.question,
          options: question.options.map((option) => ({
            label: option.label,
            description: option.description?.trim() || null,
          })),
          multiSelect: question.multiSelect,
        }));
        return { request: { kind: "question", toolKey: null, questions }, alwaysAllow: null };
      }
    }
    if (toolName === "ExitPlanMode") {
      // Claude Code injects the plan's text into the tool input before asking.
      const plan = typeof input.plan === "string" ? input.plan.trim() : "";
      return {
        request: { kind: "plan", toolKey: null, plan: plan === "" ? MISSING_PLAN_TEXT : plan },
        alwaysAllow: null,
      };
    }
    // Offered only for what the CLI itself suggested, and never a blanket rule for the whole
    // tool: the user is shown, in words, exactly the updates that would be applied.
    const updates =
      context.suppressAlwaysAllowRule === true ? [] : alwaysAllowUpdates(context.suggestions ?? []);
    const alwaysAllowScope = describeAlwaysAllow(updates);
    return {
      request: {
        kind: "approval",
        toolKey,
        toolName,
        detail: toolDetailFor(toolName, input),
        reason: approvalReason(context),
        alwaysAllowScope,
      },
      alwaysAllow: alwaysAllowScope === null ? null : updates,
    };
  };

  const canUseTool: CanUseTool = async (toolName, input, context) => {
    const refuse = (message: string): PermissionResult => ({
      behavior: "deny",
      message,
      toolUseID: context.toolUseID,
    });
    await deps.settle();
    if (!deps.canAsk() || context.signal.aborted) return refuse(UNATTENDED_MESSAGE);

    deps.announceTool(context.toolUseID, toolName, input);
    const { request, alwaysAllow } = describe(toolName, input, context);
    if (request.kind === "plan" && request.plan !== MISSING_PLAN_TEXT) {
      // Keep the plan in the conversation: the request disappears once it is answered.
      deps.emit({
        type: "text.done",
        key: `${context.toolUseID}:plan`,
        channel: "assistant",
        text: request.plan,
      });
    }
    counter += 1;
    const requestKey = context.requestId ? `${context.requestId}` : `request-${counter}`;

    return new Promise<PermissionResult>((resolve) => {
      const onAbort = () => {
        // Claude Code no longer needs the answer (the turn was interrupted, or a rule or
        // hook decided first): take the request off the user's hands.
        if (!pending.delete(requestKey)) return;
        deps.emit({ type: "request.withdrawn", requestKey });
        resolve(refuse(UNATTENDED_MESSAGE));
      };
      pending.set(requestKey, {
        request,
        toolUseId: context.toolUseID,
        input,
        alwaysAllow,
        settle(result) {
          context.signal.removeEventListener("abort", onAbort);
          resolve(result);
        },
      });
      context.signal.addEventListener("abort", onAbort, { once: true });
      deps.emit({ type: "request.opened", requestKey, request });
    });
  };

  const deny = (entry: Pending, message: string, reason: string | null): void => {
    deps.onDenied(entry.toolUseId, reason);
    entry.settle({
      behavior: "deny",
      message,
      toolUseID: entry.toolUseId,
      decisionClassification: "user_reject",
    });
  };

  return {
    canUseTool,
    respond(requestKey, response) {
      const entry = pending.get(requestKey);
      if (!entry) throw new Error(`No pending request with key "${requestKey}".`);
      if (entry.request.kind !== response.kind) {
        throw new Error(
          `Request "${requestKey}" is a ${entry.request.kind} request; it cannot take a ${response.kind} response.`,
        );
      }
      pending.delete(requestKey);
      const allow = { behavior: "allow", toolUseID: entry.toolUseId } as const;

      switch (response.kind) {
        case "approval": {
          if (response.decision === "deny") {
            const feedback = response.feedback?.trim() || null;
            deny(entry, feedback ?? DENIED_MESSAGE, feedback);
            return { type: "none" };
          }
          const always = response.decision === "allow_always" ? entry.alwaysAllow : null;
          if (always === null) {
            entry.settle({
              ...allow,
              updatedInput: entry.input,
              decisionClassification: "user_temporary",
            });
            return { type: "none" };
          }
          entry.settle({
            ...allow,
            updatedInput: entry.input,
            // Session scope only: nothing is ever written to the user's settings files.
            updatedPermissions: [...always],
            decisionClassification: "user_permanent",
          });
          const mode = modeSetBy(always);
          return mode === null ? { type: "none" } : { type: "mode_switched", mode };
        }
        case "question": {
          const questions = entry.request.kind === "question" ? entry.request.questions : [];
          // The tool expects answers keyed by question text; several choices are
          // comma-separated. `fromEntries` because the keys are the model's words: assigned
          // one by one, a question called "__proto__" would lose its answer.
          const answers = Object.fromEntries(
            questions.map((question, index) => [
              question.question,
              (response.answers[index] ?? []).join(", "),
            ]),
          );
          entry.settle({ ...allow, updatedInput: { ...entry.input, answers } });
          return { type: "none" };
        }
        case "plan": {
          if (!response.approved) {
            const feedback = response.feedback?.trim() || null;
            const message = feedback
              ? `The user wants changes to the plan: ${feedback}`
              : "The user did not approve the plan. Stay in plan mode and ask what to change.";
            deny(entry, message, feedback);
            return { type: "none" };
          }
          // Approving is an "allow" (T3 Code always denies and restores the mode later, for
          // its own UI flow). What that does, read from Claude Code 2.1.304 itself: the
          // answer's permission updates are applied first, then the tool runs and — only if
          // the mode is still `plan` — falls back to the mode from before planning. So the
          // mode to continue in travels with the approval as a session-scoped `setMode`,
          // and the CLI ends up in exactly that mode with no window in between.
          //
          // No `updatedInput`: the input we were shown has the plan text injected, and
          // sending it back would mark the plan as "edited by the user".
          //
          // Which mode that is was decided by the engine (see `ProviderResponse`).
          const mode = response.continueIn;
          entry.settle({
            ...allow,
            ...(deps.canSwitchModeLive(mode)
              ? {
                  updatedPermissions: [
                    { type: "setMode", mode: toSdkPermissionMode(mode), destination: "session" },
                  ],
                }
              : {}),
            decisionClassification: "user_temporary",
          });
          return { type: "plan_approved", mode };
        }
      }
    },
    withdrawAll(message) {
      for (const [requestKey, entry] of [...pending]) {
        pending.delete(requestKey);
        deps.emit({ type: "request.withdrawn", requestKey });
        entry.settle({ behavior: "deny", message, toolUseID: entry.toolUseId });
      }
    },
  };
}

function approvalReason(context: Parameters<CanUseTool>[2]): string | null {
  const reason = context.decisionReason?.trim();
  if (reason) return reason;
  const blockedPath = context.blockedPath?.trim();
  return blockedPath ? `Needs access to ${blockedPath}` : null;
}
