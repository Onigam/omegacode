/** Terse builders for contract objects in unit tests. Everything is parsed, so it is valid. */
import {
  PendingRequest,
  Project,
  Thread,
  TimelineItem,
  type ToolDetail,
  Turn,
  type TurnStatus,
} from "@omegacode/contracts";

let position = 0;

function base(id: string, turnId: string | null) {
  position += 1;
  return { id, threadId: "t1", turnId, position, createdAt: 1000 * position };
}

export function user(id: string, turnId = "turn1", text = "Do the thing"): TimelineItem {
  return TimelineItem.parse({ ...base(id, turnId), kind: "user_message", text, attachments: [] });
}

export function text(
  id: string,
  turnId = "turn1",
  body = "Some text",
  streaming = false,
): TimelineItem {
  return TimelineItem.parse({
    ...base(id, turnId),
    kind: "assistant_message",
    text: body,
    streaming,
  });
}

export function reasoning(id: string, turnId = "turn1", streaming = false): TimelineItem {
  return TimelineItem.parse({ ...base(id, turnId), kind: "reasoning", text: "Hmm.", streaming });
}

export function notice(
  id: string,
  turnId: string | null,
  code: string,
  level = "info",
  body = "Interrupted.",
): TimelineItem {
  return TimelineItem.parse({ ...base(id, turnId), kind: "notice", level, code, text: body });
}

interface ToolOptions {
  turnId?: string;
  status?: "running" | "completed" | "failed" | "denied";
  parent?: string;
  error?: string;
}

export function tool(id: string, detail: ToolDetail, options: ToolOptions = {}): TimelineItem {
  const common = base(id, options.turnId ?? "turn1");
  const status = options.status ?? "completed";
  return TimelineItem.parse({
    ...common,
    kind: "tool_call",
    toolName: "Tool",
    status,
    detail,
    error: options.error ?? null,
    parentItemId: options.parent ?? null,
    completedAt: status === "running" ? null : common.createdAt + 500,
  });
}

export const detail = {
  command: (command = "pnpm test", exitCode: number | null = 0): ToolDetail => ({
    type: "command",
    command,
    cwd: null,
    output: "",
    outputTruncated: false,
    exitCode,
  }),
  edit: (path: string, additions = 1, deletions = 0): ToolDetail => ({
    type: "file_edit",
    path,
    diff: "",
    additions,
    deletions,
    created: false,
  }),
  read: (path: string, range: string | null = null): ToolDetail => ({
    type: "file_read",
    path,
    range,
  }),
  search: (query = "needle", resultCount: number | null = 3): ToolDetail => ({
    type: "search",
    query,
    scope: null,
    resultCount,
  }),
  web: (target = "https://example.com/docs"): ToolDetail => ({
    type: "web",
    target,
    isSearch: false,
  }),
  todo: (): ToolDetail => ({
    type: "todo",
    entries: [
      { text: "One", status: "completed" },
      { text: "Two", status: "pending" },
    ],
  }),
  agent: (description = "explore"): ToolDetail => ({
    type: "subagent",
    description,
    agentType: null,
  }),
};

export function turn(
  id = "turn1",
  status: TurnStatus = "completed",
  error: string | null = null,
): Turn {
  return Turn.parse({
    id,
    threadId: "t1",
    status,
    startedAt: 1000,
    completedAt: status === "running" ? null : 73_000,
    usage:
      status === "running"
        ? null
        : {
            inputTokens: 12_400,
            outputTokens: 6000,
            cacheReadTokens: 90_000,
            cacheWriteTokens: 4000,
            contextTokens: 40_000,
            contextWindow: 200_000,
          },
    error,
  });
}

export function approval(id: string, itemId: string | null, turnId = "turn1"): PendingRequest {
  return PendingRequest.parse({
    kind: "approval",
    id,
    threadId: "t1",
    turnId,
    itemId,
    toolName: "Bash",
    detail: detail.command(),
    reason: null,
    alwaysAllowScope: "pnpm test",
    createdAt: 5000,
  });
}

interface ThreadOptions {
  projectId?: string;
  title?: string;
  status?: "idle" | "running" | "awaiting_input" | "error";
  unread?: boolean;
  updatedAt?: number;
  archived?: boolean;
}

export function thread(id: string, options: ThreadOptions = {}): Thread {
  return Thread.parse({
    id,
    projectId: options.projectId ?? "p1",
    title: options.title ?? id,
    provider: "claude",
    model: null,
    effort: null,
    permissionMode: "ask",
    status: options.status ?? "idle",
    unread: options.unread ?? false,
    cwd: "/repo",
    createdAt: 1,
    updatedAt: options.updatedAt ?? 1,
    archivedAt: options.archived ? 2 : null,
  });
}

export function project(id: string, name = id, createdAt = 1): Project {
  return Project.parse({ id, name, path: `/dev/${name}`, createdAt, lastOpenedAt: createdAt });
}
