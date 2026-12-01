/**
 * Domain model shared by the engine (packages/core) and the UI.
 *
 * Rules:
 * - Everything here is plain data validated by zod. No behaviour, no Node or DOM imports.
 * - Timestamps are epoch milliseconds.
 * - Provider-specific shapes never leak past the provider adapters: adapters normalise
 *   whatever the agent CLI emits into `TimelineItem` and `ToolDetail`.
 */
import { z } from "zod";

// ── Identifiers ──────────────────────────────────────────────────────────────

export const ProjectId = z.string().min(1).brand<"ProjectId">();
export type ProjectId = z.infer<typeof ProjectId>;

export const ThreadId = z.string().min(1).brand<"ThreadId">();
export type ThreadId = z.infer<typeof ThreadId>;

export const TurnId = z.string().min(1).brand<"TurnId">();
export type TurnId = z.infer<typeof TurnId>;

export const ItemId = z.string().min(1).brand<"ItemId">();
export type ItemId = z.infer<typeof ItemId>;

export const RequestId = z.string().min(1).brand<"RequestId">();
export type RequestId = z.infer<typeof RequestId>;

export const TerminalId = z.string().min(1).brand<"TerminalId">();
export type TerminalId = z.infer<typeof TerminalId>;

export const Timestamp = z.number().int().nonnegative();
export type Timestamp = z.infer<typeof Timestamp>;

// ── Providers ────────────────────────────────────────────────────────────────

/** Agent backends. Adding one means adding an adapter in core, nothing else. */
export const ProviderId = z.enum(["claude", "codex"]);
export type ProviderId = z.infer<typeof ProviderId>;

/**
 * How much the agent may do without asking.
 * - `ask`: every write or command needs approval.
 * - `accept_edits`: file edits are automatic, commands still ask.
 * - `plan`: read-only exploration, the agent proposes a plan.
 * - `full_auto`: nothing asks. The UI must make this state unmistakable.
 */
export const PermissionMode = z.enum(["ask", "accept_edits", "plan", "full_auto"]);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const ReasoningEffort = z.enum(["low", "medium", "high", "max"]);
export type ReasoningEffort = z.infer<typeof ReasoningEffort>;

export const ModelInfo = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  supportsEffort: z.boolean(),
  isDefault: z.boolean(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

export const ProviderAuthState = z.enum(["ready", "signed_out", "unknown"]);
export type ProviderAuthState = z.infer<typeof ProviderAuthState>;

export const ProviderInfo = z.object({
  id: ProviderId,
  label: z.string(),
  /** False when no usable binary was found; `problem` then says what to do. */
  available: z.boolean(),
  binaryPath: z.string().nullable(),
  version: z.string().nullable(),
  auth: ProviderAuthState,
  models: z.array(ModelInfo),
  problem: z.string().nullable(),
});
export type ProviderInfo = z.infer<typeof ProviderInfo>;

// ── Projects and threads ─────────────────────────────────────────────────────

export const Project = z.object({
  id: ProjectId,
  name: z.string(),
  /** Absolute path of the folder on disk. */
  path: z.string(),
  createdAt: Timestamp,
  lastOpenedAt: Timestamp,
});
export type Project = z.infer<typeof Project>;

/**
 * What the sidebar needs to show at a glance.
 * `awaiting_input` covers both approvals and questions: the agent is blocked on the user.
 */
export const ThreadStatus = z.enum(["idle", "running", "awaiting_input", "error"]);
export type ThreadStatus = z.infer<typeof ThreadStatus>;

export const Thread = z.object({
  id: ThreadId,
  projectId: ProjectId,
  title: z.string(),
  provider: ProviderId,
  /** Null means "provider default". */
  model: z.string().nullable(),
  effort: ReasoningEffort.nullable(),
  permissionMode: PermissionMode,
  status: ThreadStatus,
  /** True when a turn finished (or failed) while the thread was not on screen. */
  unread: z.boolean(),
  /** Directory the agent works in. Equals the project path unless a worktree is used. */
  cwd: z.string(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  archivedAt: Timestamp.nullable(),
});
export type Thread = z.infer<typeof Thread>;

// ── Turns ────────────────────────────────────────────────────────────────────

export const TokenUsage = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheWriteTokens: z.number().int().nonnegative(),
  /** Tokens currently occupying the context window, when the provider reports it. */
  contextTokens: z.number().int().nonnegative().nullable(),
  contextWindow: z.number().int().positive().nullable(),
});
export type TokenUsage = z.infer<typeof TokenUsage>;

export const TurnStatus = z.enum(["running", "completed", "interrupted", "failed"]);
export type TurnStatus = z.infer<typeof TurnStatus>;

export const Turn = z.object({
  id: TurnId,
  threadId: ThreadId,
  status: TurnStatus,
  startedAt: Timestamp,
  completedAt: Timestamp.nullable(),
  usage: TokenUsage.nullable(),
  /** Human-readable failure reason when `status` is `failed`. */
  error: z.string().nullable(),
});
export type Turn = z.infer<typeof Turn>;

// ── Timeline ─────────────────────────────────────────────────────────────────

export const Attachment = z.object({
  kind: z.enum(["image", "file"]),
  /** Absolute path on disk. Attachments are referenced, never copied or uploaded by the app. */
  path: z.string(),
  name: z.string(),
  mediaType: z.string().nullable(),
});
export type Attachment = z.infer<typeof Attachment>;

export const TodoEntry = z.object({
  text: z.string(),
  status: z.enum(["pending", "in_progress", "completed"]),
});
export type TodoEntry = z.infer<typeof TodoEntry>;

/**
 * Normalised description of what a tool call does. The UI renders one compact row per
 * `type`; `other` is the escape hatch for tools we do not model (it shows raw JSON input).
 */
export const ToolDetail = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("command"),
    command: z.string(),
    cwd: z.string().nullable(),
    /** Combined stdout/stderr, possibly truncated by the engine (see `outputTruncated`). */
    output: z.string(),
    outputTruncated: z.boolean(),
    exitCode: z.number().int().nullable(),
  }),
  z.object({
    type: z.literal("file_edit"),
    path: z.string(),
    /** Unified diff of this single edit, without the `diff --git` header. Empty until known. */
    diff: z.string(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    /** True when the edit created the file. */
    created: z.boolean(),
  }),
  z.object({
    type: z.literal("file_read"),
    path: z.string(),
    /** e.g. "lines 10-80"; null for a whole-file read. */
    range: z.string().nullable(),
  }),
  z.object({
    type: z.literal("search"),
    /** What was searched for: a regex, a glob, or a query. */
    query: z.string(),
    scope: z.string().nullable(),
    resultCount: z.number().int().nonnegative().nullable(),
  }),
  z.object({
    type: z.literal("web"),
    /** A fetched URL or a web search query. Network access is the agent's, not the app's. */
    target: z.string(),
    isSearch: z.boolean(),
  }),
  z.object({
    type: z.literal("todo"),
    entries: z.array(TodoEntry),
  }),
  z.object({
    type: z.literal("subagent"),
    description: z.string(),
    agentType: z.string().nullable(),
  }),
  z.object({
    type: z.literal("mcp"),
    server: z.string(),
    tool: z.string(),
    input: z.string(),
  }),
  z.object({
    type: z.literal("other"),
    /** JSON-encoded tool input, pretty-printed. */
    input: z.string(),
  }),
]);
export type ToolDetail = z.infer<typeof ToolDetail>;

/** Most UTF-16 code units of command output kept on a tool call; past it only the tail is kept. */
export const COMMAND_OUTPUT_LIMIT = 256 * 1024;

export const ToolCallStatus = z.enum(["running", "completed", "failed", "denied"]);
export type ToolCallStatus = z.infer<typeof ToolCallStatus>;

const itemBase = {
  id: ItemId,
  threadId: ThreadId,
  /** Null only for items created outside a turn (e.g. a session notice). */
  turnId: TurnId.nullable(),
  /** Position in the thread; strictly increasing, gaps allowed. */
  position: z.number().int().nonnegative(),
  createdAt: Timestamp,
};

export const UserMessageItem = z.object({
  ...itemBase,
  kind: z.literal("user_message"),
  text: z.string(),
  attachments: z.array(Attachment),
});
export type UserMessageItem = z.infer<typeof UserMessageItem>;

export const AssistantMessageItem = z.object({
  ...itemBase,
  kind: z.literal("assistant_message"),
  /** Markdown. Grows through `item.text_delta` events while `streaming` is true. */
  text: z.string(),
  streaming: z.boolean(),
});
export type AssistantMessageItem = z.infer<typeof AssistantMessageItem>;

export const ReasoningItem = z.object({
  ...itemBase,
  kind: z.literal("reasoning"),
  text: z.string(),
  streaming: z.boolean(),
});
export type ReasoningItem = z.infer<typeof ReasoningItem>;

export const ToolCallItem = z.object({
  ...itemBase,
  kind: z.literal("tool_call"),
  /** Provider's tool name, kept for display and debugging (e.g. "Bash", "Edit"). */
  toolName: z.string(),
  status: ToolCallStatus,
  detail: ToolDetail,
  /** Short failure or denial reason. */
  error: z.string().nullable(),
  /** Set when the call ran inside a sub-agent: the id of that sub-agent's tool call. */
  parentItemId: ItemId.nullable(),
  completedAt: Timestamp.nullable(),
});
export type ToolCallItem = z.infer<typeof ToolCallItem>;

export const NoticeItem = z.object({
  ...itemBase,
  kind: z.literal("notice"),
  level: z.enum(["info", "warning", "error"]),
  /** Machine-readable cause so the UI can offer the right action. */
  code: z.enum([
    "provider_error",
    "auth_required",
    "context_compacted",
    "interrupted",
    "rate_limited",
    "generic",
  ]),
  text: z.string(),
});
export type NoticeItem = z.infer<typeof NoticeItem>;

export const TimelineItem = z.discriminatedUnion("kind", [
  UserMessageItem,
  AssistantMessageItem,
  ReasoningItem,
  ToolCallItem,
  NoticeItem,
]);
export type TimelineItem = z.infer<typeof TimelineItem>;

// ── Requests: moments where the agent is blocked on the user ─────────────────

export const ApprovalDecision = z.enum(["allow_once", "allow_always", "deny"]);
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

export const ApprovalRequest = z.object({
  kind: z.literal("approval"),
  id: RequestId,
  threadId: ThreadId,
  turnId: TurnId,
  /** The timeline tool call this approval is about, when it already exists. */
  itemId: ItemId.nullable(),
  toolName: z.string(),
  detail: ToolDetail,
  /** Why the agent says it needs this, when the provider gives a reason. */
  reason: z.string().nullable(),
  /** What "always allow" would cover, in words (e.g. "all `pnpm test` commands"). Null hides it. */
  alwaysAllowScope: z.string().nullable(),
  createdAt: Timestamp,
});
export type ApprovalRequest = z.infer<typeof ApprovalRequest>;

export const QuestionOption = z.object({
  label: z.string(),
  description: z.string().nullable(),
});
export type QuestionOption = z.infer<typeof QuestionOption>;

export const Question = z.object({
  header: z.string().nullable(),
  question: z.string(),
  options: z.array(QuestionOption),
  multiSelect: z.boolean(),
});
export type Question = z.infer<typeof Question>;

export const QuestionRequest = z.object({
  kind: z.literal("question"),
  id: RequestId,
  threadId: ThreadId,
  turnId: TurnId,
  itemId: ItemId.nullable(),
  questions: z.array(Question),
  createdAt: Timestamp,
});
export type QuestionRequest = z.infer<typeof QuestionRequest>;

/** The agent finished planning (plan mode) and asks to start implementing. */
export const PlanRequest = z.object({
  kind: z.literal("plan"),
  id: RequestId,
  threadId: ThreadId,
  turnId: TurnId,
  itemId: ItemId.nullable(),
  /** Markdown plan. */
  plan: z.string(),
  createdAt: Timestamp,
});
export type PlanRequest = z.infer<typeof PlanRequest>;

export const PendingRequest = z.discriminatedUnion("kind", [
  ApprovalRequest,
  QuestionRequest,
  PlanRequest,
]);
export type PendingRequest = z.infer<typeof PendingRequest>;

export const RequestResponse = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("approval"),
    decision: ApprovalDecision,
    /** Optional note sent back to the agent, mostly useful with `deny`. */
    feedback: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("question"),
    /** One entry per question, each the chosen option labels or free text. */
    answers: z.array(z.array(z.string())),
  }),
  z.object({
    kind: z.literal("plan"),
    approved: z.boolean(),
    /** Mode to continue in when approved. */
    continueIn: PermissionMode.nullable(),
    feedback: z.string().nullable(),
  }),
]);
export type RequestResponse = z.infer<typeof RequestResponse>;

// ── Git ──────────────────────────────────────────────────────────────────────

export const ChangedFile = z.object({
  path: z.string(),
  /** Previous path for renames. */
  previousPath: z.string().nullable(),
  status: z.enum(["added", "modified", "deleted", "renamed", "untracked"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  binary: z.boolean(),
});
export type ChangedFile = z.infer<typeof ChangedFile>;

export const GitStatus = z.object({
  isRepository: z.boolean(),
  branch: z.string().nullable(),
  files: z.array(ChangedFile),
});
export type GitStatus = z.infer<typeof GitStatus>;

// ── Settings ─────────────────────────────────────────────────────────────────

export const ThemePreference = z.enum(["system", "light", "dark"]);
export type ThemePreference = z.infer<typeof ThemePreference>;

export const Settings = z.object({
  theme: ThemePreference,
  /** UI scale step: -1 small, 0 default, 1 large. */
  fontScale: z.number().int().min(-1).max(1),
  defaultProvider: ProviderId,
  defaultPermissionMode: PermissionMode,
  /** Per-provider overrides. A null binary path means auto-detect. */
  providers: z.record(
    ProviderId,
    z.object({
      binaryPath: z.string().nullable(),
      defaultModel: z.string().nullable(),
    }),
  ),
  /**
   * Ask agent CLIs to switch off their own telemetry and non-essential network traffic
   * (through the environment variables they document). On by default.
   */
  disableAgentTelemetry: z.boolean(),
  /** Command used by "Open in editor", e.g. "code" or "zed". Null uses the system default. */
  editorCommand: z.string().nullable(),
});
export type Settings = z.infer<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  fontScale: 0,
  defaultProvider: "claude",
  defaultPermissionMode: "ask",
  providers: {
    claude: { binaryPath: null, defaultModel: null },
    codex: { binaryPath: null, defaultModel: null },
  },
  disableAgentTelemetry: true,
  editorCommand: null,
};

export const AppInfo = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.string(),
  arch: z.string(),
  /** Where the app keeps its database and logs. */
  dataDir: z.string(),
  electronVersion: z.string().nullable(),
});
export type AppInfo = z.infer<typeof AppInfo>;
