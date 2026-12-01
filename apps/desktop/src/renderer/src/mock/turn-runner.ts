/**
 * Plays a script into a mock thread. In instant mode every delay just moves the mock clock,
 * which is how history is built; in timed mode each step schedules the next with a single
 * timeout (no intervals, no polling), so a turn unfolds like a real one and can be stopped.
 */
import type { ItemId, RequestResponse, TurnId } from "@omegacode/contracts";
import type { ScriptStep, ToolScript } from "./script";
import type { MockThread, RuntimeHost } from "./thread-runtime";

const TEXT_CHUNK_MS = 45;
const REASONING_CHUNK_MS = 60;
const OUTPUT_CHUNK_MS = 280;
const DEFAULT_TOOL_MS = 500;

/** Splits text into small word groups, the way coalesced provider deltas arrive. */
function chunksOf(text: string): string[] {
  return text.match(/\s*\S+(?:\s+\S+){0,2}|\s+$/g) ?? [text];
}

export class TurnRunner {
  private cancelled = false;
  private readonly pending = new Set<unknown>();

  constructor(
    private readonly thread: MockThread,
    private readonly host: RuntimeHost,
    private readonly turnId: TurnId,
    private instant: boolean,
  ) {}

  run(steps: readonly ScriptStep[], done: () => void): void {
    this.sequence(steps, null, done);
  }

  cancel(): void {
    this.cancelled = true;
    for (const handle of this.pending) this.host.timers.clear(handle);
    this.pending.clear();
  }

  private sequence(steps: readonly ScriptStep[], parentId: ItemId | null, done: () => void): void {
    const next = (index: number): void => {
      if (this.cancelled) return;
      const step = steps[index];
      if (!step) {
        done();
        return;
      }
      this.play(step, parentId, () => next(index + 1));
    };
    next(0);
  }

  private delay(ms: number, callback: () => void): void {
    if (this.instant) {
      this.host.advance(ms);
      callback();
      return;
    }
    const handle = this.host.timers.set(() => {
      this.pending.delete(handle);
      if (!this.cancelled) callback();
    }, ms);
    this.pending.add(handle);
  }

  private play(step: ScriptStep, parentId: ItemId | null, done: () => void): void {
    switch (step.type) {
      case "live":
        this.instant = false;
        this.host.syncClock();
        done();
        return;
      case "reasoning":
        this.stream("reasoning", step.text, REASONING_CHUNK_MS, () =>
          this.delay(step.pauseMs ?? 0, done),
        );
        return;
      case "text":
        this.stream("assistant_message", step.text, TEXT_CHUNK_MS, done);
        return;
      case "tool":
        this.tool(step, parentId, done);
        return;
      case "parallel": {
        let remaining = step.tools.length;
        for (const tool of step.tools) {
          this.tool(tool, parentId, () => {
            remaining -= 1;
            if (remaining === 0) done();
          });
        }
        return;
      }
      case "question":
        this.ask(
          {
            kind: "question",
            id: this.thread.nextRequestId(),
            threadId: this.thread.thread.id,
            turnId: this.turnId,
            itemId: null,
            questions: step.questions,
            createdAt: this.host.now(),
          },
          done,
        );
        return;
      case "plan":
        this.ask(
          {
            kind: "plan",
            id: this.thread.nextRequestId(),
            threadId: this.thread.thread.id,
            turnId: this.turnId,
            itemId: null,
            plan: step.plan,
            createdAt: this.host.now(),
          },
          (response) => {
            if (response.kind === "plan" && response.approved) {
              this.thread.patch({ permissionMode: response.continueIn ?? "ask" });
              done();
              return;
            }
            this.stream(
              "assistant_message",
              "Understood — I'll revise the plan.",
              TEXT_CHUNK_MS,
              () => this.thread.finishTurn({ status: "completed" }),
            );
          },
        );
        return;
      case "notice":
        this.thread.addItem({
          ...this.thread.itemBase(this.turnId),
          kind: "notice",
          level: step.level,
          code: step.code,
          text: step.text,
        });
        done();
        return;
      case "fail":
        this.thread.finishTurn({ status: "failed", error: step.error, code: step.code });
        return;
      case "stop":
        this.thread.interrupt();
        return;
    }
  }

  private stream(
    kind: "assistant_message" | "reasoning",
    text: string,
    chunkMs: number,
    done: () => void,
  ): void {
    const base = this.thread.itemBase(this.turnId);
    this.thread.addItem({ ...base, kind, text: "", streaming: true });
    // History needs the same event shapes and total time, not the same pacing: one delta.
    const paced = chunksOf(text);
    const chunks = this.instant ? [text] : paced;
    const stepMs = this.instant ? chunkMs * paced.length : chunkMs;
    const pump = (index: number): void => {
      const chunk = chunks[index];
      if (chunk === undefined) {
        this.thread.finishText(base.id, text);
        done();
        return;
      }
      this.delay(stepMs, () => {
        this.thread.appendText(base.id, chunk);
        pump(index + 1);
      });
    };
    pump(0);
  }

  private needsApproval(step: ToolScript): boolean {
    if (!step.approval || this.instant) return false;
    const mode = this.thread.thread.permissionMode;
    if (mode === "full_auto") return false;
    if (mode === "accept_edits" && step.detail.type === "file_edit") return false;
    const scope = step.approval.alwaysAllowScope;
    return scope === null || !this.thread.allowedScopes.has(scope);
  }

  private tool(step: ToolScript, parentId: ItemId | null, done: () => void): void {
    const base = this.thread.itemBase(this.turnId);
    this.thread.addItem({
      ...base,
      kind: "tool_call",
      toolName: step.toolName,
      status: "running",
      detail: step.detail,
      error: null,
      parentItemId: parentId,
      completedAt: null,
    });

    const finish = (): void => {
      this.thread.updateTool(base.id, {
        status: step.fail === undefined ? "completed" : "failed",
        ...(step.result ? { detail: step.result } : {}),
        error: step.fail ?? null,
        completedAt: this.host.now(),
      });
      done();
    };
    const execute = (): void => {
      const chunks = step.outputChunks ?? [];
      const pump = (index: number): void => {
        const chunk = chunks[index];
        if (chunk === undefined) {
          if (step.children) this.sequence(step.children, base.id, () => this.delay(120, finish));
          else this.delay(step.ms ?? DEFAULT_TOOL_MS, finish);
          return;
        }
        this.delay(OUTPUT_CHUNK_MS, () => {
          this.thread.appendOutput(base.id, chunk);
          pump(index + 1);
        });
      };
      pump(0);
    };

    if (!this.needsApproval(step) || !step.approval) {
      execute();
      return;
    }
    const scope = step.approval.alwaysAllowScope;
    this.ask(
      {
        kind: "approval",
        id: this.thread.nextRequestId(),
        threadId: this.thread.thread.id,
        turnId: this.turnId,
        itemId: base.id,
        toolName: step.toolName,
        detail: step.detail,
        reason: step.approval.reason,
        alwaysAllowScope: scope,
        createdAt: this.host.now(),
      },
      (response) => {
        if (response.kind !== "approval") return;
        if (response.decision === "deny") {
          this.thread.updateTool(base.id, {
            status: "denied",
            error: response.feedback ?? "Denied",
            completedAt: this.host.now(),
          });
          done();
          return;
        }
        if (response.decision === "allow_always" && scope !== null) {
          this.thread.allowedScopes.add(scope);
        }
        execute();
      },
    );
  }

  private ask(
    request: Parameters<MockThread["openRequest"]>[0],
    onResponse: (response: RequestResponse) => void,
  ): void {
    // Questions and plans cannot be auto-answered, so history scripts simply skip them.
    if (this.instant) {
      onResponse(
        request.kind === "approval"
          ? { kind: "approval", decision: "allow_once", feedback: null }
          : request.kind === "question"
            ? { kind: "question", answers: [] }
            : { kind: "plan", approved: true, continueIn: null, feedback: null },
      );
      return;
    }
    this.thread.openRequest(request, (response) => {
      if (!this.cancelled) onResponse(response);
    });
  }
}
