/**
 * Turns a thread's flat item list into what the timeline shows (docs/design.md §5):
 * per turn, the user message, one work group, the answer, then how the turn ended.
 * Pure. What goes inside a work group is decided here; how a group summarises and
 * expands is in work-group.ts.
 */
import type {
  AssistantMessageItem,
  NoticeItem,
  PendingRequest,
  TimelineItem,
  TokenUsage,
  ToolCallItem,
  Turn,
  UserMessageItem,
} from "@omegacode/contracts";
import { type Step, summarizeSteps, type ToolStep, type WorkGroup } from "./work-group";

/** One user message and what the agent did in reply. A turn has several only when the user
 * sent a follow-up that the agent picked up mid-turn. */
export interface TurnSegment {
  key: string;
  user: UserMessageItem | null;
  work: WorkGroup | null;
  answer: AssistantMessageItem | null;
}

export interface RequestCard {
  request: PendingRequest;
  /** The tool call the request is about; it leaves the work group while the request is open. */
  item: ToolCallItem | null;
}

export type TurnEnd =
  | { kind: "none" }
  | { kind: "stopped"; text: string }
  | { kind: "error"; code: NoticeItem["code"]; detail: string };

export interface TurnFooter {
  durationMs: number;
  /** Input plus output tokens; null when the provider reported no usage. */
  tokens: number | null;
  usage: TokenUsage | null;
  filesChanged: number;
  additions: number;
  deletions: number;
}

export interface TurnModel {
  key: string;
  turn: Turn | null;
  running: boolean;
  segments: TurnSegment[];
  requests: RequestCard[];
  notices: NoticeItem[];
  end: TurnEnd;
  footer: TurnFooter | null;
}

// ── Building the model ───────────────────────────────────────────────────────

function buildSteps(
  agentItems: readonly TimelineItem[],
  excluded: ReadonlySet<string>,
  endOfTurn: number | null,
): Step[] {
  const childrenOf = new Map<string, ToolCallItem[]>();
  for (const item of agentItems) {
    if (item.kind !== "tool_call" || item.parentItemId === null) continue;
    const siblings = childrenOf.get(item.parentItemId) ?? [];
    siblings.push(item);
    childrenOf.set(item.parentItemId, siblings);
  }
  const known = new Set<string>(agentItems.map((item) => item.id));

  const toolStep = (item: ToolCallItem): ToolStep => ({
    kind: "tool",
    id: item.id,
    item,
    children: (childrenOf.get(item.id) ?? []).map(toolStep),
  });

  const steps: Step[] = [];
  agentItems.forEach((item, index) => {
    if (excluded.has(item.id)) return;
    if (item.kind === "tool_call") {
      // A child whose parent is not in this segment is shown at the top level rather than lost.
      if (item.parentItemId !== null && known.has(item.parentItemId)) return;
      steps.push(toolStep(item));
    } else if (item.kind === "reasoning") {
      const next = agentItems[index + 1]?.createdAt ?? endOfTurn;
      const durationMs =
        item.streaming || next === null ? null : Math.max(0, next - item.createdAt);
      steps.push({ kind: "reasoning", id: item.id, item, durationMs });
    } else if (item.kind === "assistant_message") {
      steps.push({ kind: "note", id: item.id, item });
    }
  });
  return steps;
}

function pickAnswer(
  agentItems: readonly TimelineItem[],
  finishedLastSegment: boolean,
): AssistantMessageItem | null {
  if (finishedLastSegment) {
    // Finished: the last assistant text is the answer, wherever trailing tool calls landed.
    for (let index = agentItems.length - 1; index >= 0; index -= 1) {
      const item = agentItems[index];
      if (item?.kind === "assistant_message") return item;
    }
    return null;
  }
  // Still running (or cut short by a follow-up): text is the answer only while nothing
  // follows it; once a tool call does, it folds into the work group as a note.
  const last = agentItems.at(-1);
  return last?.kind === "assistant_message" ? last : null;
}

function buildFooter(turn: Turn, items: readonly TimelineItem[]): TurnFooter | null {
  if (turn.completedAt === null) return null;
  const paths = new Set<string>();
  let additions = 0;
  let deletions = 0;
  for (const item of items) {
    if (item.kind !== "tool_call" || item.status !== "completed") continue;
    if (item.detail.type !== "file_edit") continue;
    paths.add(item.detail.path);
    additions += item.detail.additions;
    deletions += item.detail.deletions;
  }
  return {
    durationMs: turn.completedAt - turn.startedAt,
    tokens: turn.usage ? turn.usage.inputTokens + turn.usage.outputTokens : null,
    usage: turn.usage,
    filesChanged: paths.size,
    additions,
    deletions,
  };
}

function buildEnd(turn: Turn | null, notices: readonly NoticeItem[]): TurnEnd {
  if (!turn) return { kind: "none" };
  if (turn.status === "interrupted") {
    const notice = notices.find((candidate) => candidate.code === "interrupted");
    const text = notice ? notice.text.replace(/^Interrupted\./, "Stopped.") : "Stopped.";
    return { kind: "stopped", text };
  }
  if (turn.status === "failed") {
    const notice = [...notices].reverse().find((candidate) => candidate.level === "error");
    return {
      kind: "error",
      code: notice?.code ?? "generic",
      detail: turn.error ?? notice?.text ?? "Unknown error",
    };
  }
  return { kind: "none" };
}

/** Notices folded into the turn's ending are not repeated as separate rows. */
function remainingNotices(turn: Turn | null, notices: readonly NoticeItem[]): NoticeItem[] {
  if (!turn) return [...notices];
  if (turn.status === "interrupted") {
    const first = notices.find((candidate) => candidate.code === "interrupted");
    return notices.filter((notice) => notice !== first);
  }
  if (turn.status === "failed") {
    const last = [...notices].reverse().find((candidate) => candidate.level === "error");
    return notices.filter((notice) => notice !== last);
  }
  return [...notices];
}

export function buildTurn(
  key: string,
  turn: Turn | null,
  items: readonly TimelineItem[],
  requests: readonly PendingRequest[],
): TurnModel {
  const running = turn?.status === "running";
  const finished = turn !== null && !running;
  const notices = items.filter((item): item is NoticeItem => item.kind === "notice");

  const byId = new Map<string, TimelineItem>(items.map((item) => [item.id, item]));
  const cards: RequestCard[] = requests.map((request) => {
    const linked = request.itemId === null ? undefined : byId.get(request.itemId);
    return { request, item: linked?.kind === "tool_call" ? linked : null };
  });
  const excluded = new Set<string>(cards.flatMap((card) => (card.item ? [card.item.id] : [])));

  // Split at each user message.
  const chunks: { user: UserMessageItem | null; agentItems: TimelineItem[] }[] = [];
  for (const item of items) {
    if (item.kind === "notice") continue;
    if (item.kind === "user_message") {
      chunks.push({ user: item, agentItems: [] });
      continue;
    }
    const chunk = chunks.at(-1);
    if (chunk) chunk.agentItems.push(item);
    else chunks.push({ user: null, agentItems: [item] });
  }

  const segments = chunks.map((chunk, index): TurnSegment => {
    const isLast = index === chunks.length - 1;
    const answer = pickAnswer(chunk.agentItems, finished && isLast);
    const workItems = chunk.agentItems.filter((item) => item !== answer);
    const steps = buildSteps(workItems, excluded, turn?.completedAt ?? null);
    const segmentKey = `${key}:${chunk.user?.id ?? index}`;
    return {
      key: segmentKey,
      user: chunk.user,
      work:
        steps.length > 0 || (running && isLast)
          ? { key: segmentKey, steps, summary: summarizeSteps(steps) }
          : null,
      answer,
    };
  });

  return {
    key,
    turn,
    running,
    segments,
    requests: cards,
    notices: remainingNotices(turn, notices),
    end: buildEnd(turn, notices),
    footer: turn && finished ? buildFooter(turn, items) : null,
  };
}

interface TurnInputs {
  turn: Turn | null;
  items: TimelineItem[];
  requests: PendingRequest[];
  model: TurnModel;
}

function sameElements<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Returns a `buildTimeline` that remembers each turn's model and hands back the same object
 * while that turn's inputs are unchanged, so a streaming delta re-renders one turn, not all.
 */
export function createTimelineBuilder() {
  let previous = new Map<string, TurnInputs>();

  return function buildTimeline(
    items: readonly TimelineItem[],
    turns: readonly Turn[],
    pendingRequests: readonly PendingRequest[],
  ): TurnModel[] {
    const turnById = new Map<string, Turn>(turns.map((turn) => [turn.id, turn]));
    const order: string[] = [];
    const itemsByKey = new Map<string, TimelineItem[]>();
    for (const item of items) {
      // Items outside a turn (session notices) each stand alone, in position order.
      const key = item.turnId ?? `item:${item.id}`;
      let bucket = itemsByKey.get(key);
      if (!bucket) {
        bucket = [];
        itemsByKey.set(key, bucket);
        order.push(key);
      }
      bucket.push(item);
    }
    // A turn that has started but has no items yet still shows as working.
    for (const turn of turns) {
      if (turn.status === "running" && !itemsByKey.has(turn.id)) {
        itemsByKey.set(turn.id, []);
        order.push(turn.id);
      }
    }

    const next = new Map<string, TurnInputs>();
    const models = order.map((key) => {
      const turn = turnById.get(key) ?? null;
      const turnItems = itemsByKey.get(key) ?? [];
      const requests = pendingRequests.filter((request) => request.turnId === key);
      const cached = previous.get(key);
      const reusable =
        cached !== undefined &&
        cached.turn === turn &&
        sameElements(cached.items, turnItems) &&
        sameElements(cached.requests, requests);
      const model = reusable ? cached.model : buildTurn(key, turn, turnItems, requests);
      next.set(key, { turn, items: turnItems, requests, model });
      return model;
    });
    previous = next;
    return models;
  };
}

/** The latest todo list the agent wrote, for the Plan tab. */
export function latestTodos(items: readonly TimelineItem[]) {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === "tool_call" && item.detail.type === "todo") return item.detail.entries;
  }
  return null;
}

/** Paths this thread's agent edited, for ordering the Changes file list. */
export function editedPaths(items: readonly TimelineItem[]): Set<string> {
  const paths = new Set<string>();
  for (const item of items) {
    if (item.kind === "tool_call" && item.detail.type === "file_edit") paths.add(item.detail.path);
  }
  return paths;
}
