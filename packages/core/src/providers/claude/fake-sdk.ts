/** Test support: a scripted stand-in for the SDK's `query`, so tests spawn nothing. */
import { createInputQueue } from "./input-queue.ts";
import type {
  CanUseTool,
  ClaudeQuery,
  ClaudeQueryFn,
  PermissionResult,
  SDKUserMessage,
  SdkOptions,
} from "./sdk.ts";

type PermissionContext = Parameters<CanUseTool>[2];

/** Stands in for the SDK's Query: tests feed it messages and inspect what it was asked. */
export class FakeQuery implements ClaudeQuery {
  readonly options: SdkOptions;
  /** User messages the adapter pushed, in order. */
  readonly received: SDKUserMessage[] = [];
  /** Control calls the adapter made, e.g. "interrupt", "setModel:sonnet". */
  readonly calls: string[] = [];
  closed = false;
  /** Control calls named here reject, as when the CLI refuses a live change. */
  readonly refuse = new Set<string>();
  /** What the CLI's handshake answers; replace to script the probe. */
  initialization: () => Promise<unknown> = () => Promise.resolve({});
  /** True once the adapter ended the prompt stream. */
  promptEnded = false;
  private readonly outgoing = createInputQueue<unknown>();
  private failure: Error | null = null;

  constructor(prompt: AsyncIterable<SDKUserMessage>, options: SdkOptions) {
    this.options = options;
    void this.drain(prompt);
  }

  private async drain(prompt: AsyncIterable<SDKUserMessage>): Promise<void> {
    for await (const message of prompt) this.received.push(message);
    this.promptEnded = true;
  }

  /** Delivers messages as if the CLI had written them. */
  send(...messages: unknown[]): void {
    for (const message of messages) this.outgoing.push(message);
  }

  /** Ends the stream as if the CLI process exited, cleanly or with an error. */
  exit(error?: Error): void {
    this.failure = error ?? null;
    this.outgoing.end();
  }

  /** Calls the adapter's `canUseTool` the way the SDK would. */
  askPermission(
    toolName: string,
    input: Record<string, unknown>,
    context: Partial<PermissionContext> & { toolUseID: string },
  ): Promise<PermissionResult | null> {
    const canUseTool = this.options.canUseTool;
    if (!canUseTool) throw new Error("The adapter did not install canUseTool");
    return canUseTool(toolName, input, {
      signal: new AbortController().signal,
      requestId: `control-${context.toolUseID}`,
      ...context,
    });
  }

  [Symbol.asyncIterator](): AsyncIterator<unknown> {
    const source = this.outgoing[Symbol.asyncIterator]();
    return {
      next: async () => {
        const result = await source.next();
        if (result.done && this.failure) throw this.failure;
        return result;
      },
    };
  }

  private control(name: string): Promise<void> {
    this.calls.push(name);
    const kind = name.split(":")[0] ?? name;
    return this.refuse.has(kind) ? Promise.reject(new Error(`${kind} refused`)) : Promise.resolve();
  }

  interrupt(): Promise<unknown> {
    return this.control("interrupt");
  }
  setPermissionMode(mode: string): Promise<unknown> {
    return this.control(`setPermissionMode:${mode}`);
  }
  setModel(model?: string): Promise<void> {
    return this.control(`setModel:${model ?? "(default)"}`);
  }
  applyFlagSettings(settings: { effortLevel: string | null }): Promise<void> {
    return this.control(`effort:${settings.effortLevel ?? "(default)"}`);
  }
  initializationResult(): Promise<unknown> {
    this.calls.push("initializationResult");
    return this.initialization();
  }
  close(): void {
    this.calls.push("close");
    this.closed = true;
    this.outgoing.end();
  }
}

export function createFakeSdk(configure: (query: FakeQuery) => void = () => {}) {
  const queries: FakeQuery[] = [];
  const query: ClaudeQueryFn = ({ prompt, options }) => {
    const created = new FakeQuery(prompt, options);
    configure(created);
    queries.push(created);
    return created;
  };
  return {
    query,
    queries,
    /** The most recently started query. */
    get current(): FakeQuery {
      const last = queries.at(-1);
      if (!last) throw new Error("No query was started");
      return last;
    },
  };
}
