/**
 * The effect layer: everything that talks to the engine or reacts to its events. Components
 * call these functions; reducers stay pure; stores stay dumb.
 */
import {
  type Attachment,
  type EngineEvent,
  isThreadEvent,
  type PendingRequest,
  type RequestResponse,
  type RpcParams,
  type Settings,
  type ThreadEvent,
} from "@omegacode/contracts";
import { api, errorMessage } from "@/lib/bridge";
import { focusComposer } from "@/lib/focus";
import { emitTerminalEvent } from "@/lib/terminal-bus";
import { composer, isEmptyDraft } from "./composer-store";
import { useEngineStore } from "./engine-store";
import { refreshGit } from "./git-store";
import {
  applyAppEvent,
  applyBootstrap,
  applyThreadEvent,
  applyThreadSnapshot,
  loadingThreadCache,
} from "./reducers";
import { requestSubject, requestTitle } from "./selectors/steps";
import { ui, useUiStore } from "./ui-store";

let unsubscribe: (() => void) | null = null;

/** Runs an engine call whose failure should be shown, not thrown. Returns null on failure. */
async function attempt<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    ui.notify(errorMessage(error));
    return null;
  }
}

// ── Boot ─────────────────────────────────────────────────────────────────────

export interface BootHints {
  /** Overrides the remembered thread (used by mock scenarios). */
  activeThreadId?: string | null;
}

export async function startApp(hints: BootHints = {}): Promise<void> {
  ui.set({ boot: { status: "loading" } });
  unsubscribe?.();
  unsubscribe = null;
  try {
    // Subscribe first: an event that arrives while bootstrap is in flight is newer than it.
    unsubscribe = api.subscribe(handleEvent);
    const bootstrap = await api.call("app.bootstrap", {});
    useEngineStore.setState((state) => applyBootstrap(state, bootstrap));
    ui.set({ boot: { status: "ready" } });
  } catch (error) {
    ui.set({ boot: { status: "failed", message: errorMessage(error) } });
    return;
  }
  const { threads } = useEngineStore.getState();
  const remembered = hints.activeThreadId ?? useUiStore.getState().activeThreadId;
  const initial =
    remembered !== null && threads[remembered]
      ? remembered
      : (Object.values(threads)
          .filter((thread) => thread.archivedAt === null)
          .sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null);
  if (initial === null) ui.set({ activeThreadId: null });
  else await openThread(initial);
}

export function stopApp(): void {
  unsubscribe?.();
  unsubscribe = null;
}

// ── Events ───────────────────────────────────────────────────────────────────

function handleEvent(event: EngineEvent): void {
  if (isThreadEvent(event)) {
    handleThreadEvent(event);
    return;
  }
  useEngineStore.setState((state) => applyAppEvent(state, event));
  if (event.type === "terminal.data") {
    emitTerminalEvent({ type: "data", terminalId: event.terminalId, data: event.data });
  } else if (event.type === "terminal.exited") {
    emitTerminalEvent({ type: "exited", terminalId: event.terminalId, exitCode: event.exitCode });
  } else if (event.type === "thread.removed") {
    onThreadRemoved(event.threadId);
  }
}

function handleThreadEvent(event: ThreadEvent): void {
  const { threadId } = event;
  const cache = useEngineStore.getState().caches[threadId];
  // Threads that were never opened have no cache; their events only matter once a snapshot
  // is loaded, and that snapshot will already include them.
  if (!cache) return;
  const next = applyThreadEvent(cache, event);
  if (next === cache) return;
  useEngineStore.setState((state) => ({ caches: { ...state.caches, [threadId]: next } }));

  if (next.status === "stale" && cache.status === "ready") {
    onCacheStale(threadId);
    return;
  }
  if (next.status !== "ready") return;
  if (event.type === "turn.finished") onTurnFinished(threadId, event.turn.status);
  else if (event.type === "request.opened" && useUiStore.getState().activeThreadId === threadId) {
    // Other threads show their state in the sidebar; only this one speaks.
    announceRequest(event.request);
  }
}

function onCacheStale(threadId: string): void {
  if (useUiStore.getState().activeThreadId === threadId) {
    void loadSnapshot(threadId);
    return;
  }
  // `threads.open` tells the engine the thread is on screen, so a background thread is not
  // reloaded: its cache is dropped and rebuilt when the user returns to it.
  useEngineStore.setState((state) => {
    const { [threadId]: _dropped, ...caches } = state.caches;
    return { caches };
  });
}

function onTurnFinished(
  threadId: string,
  status: "running" | "completed" | "interrupted" | "failed",
): void {
  const isActive = useUiStore.getState().activeThreadId === threadId;
  if (isActive) {
    ui.announce(status === "failed" ? "Error" : "Turn finished");
    void refreshGit(threadId, isChangesShowing());
  }
  if (status === "completed") {
    const queued = composer.takeQueued(threadId);
    if (queued) void deliver(threadId, queued.text, queued.attachments);
  } else {
    // Stopped or failed: the follow-up was written for a turn that did not finish, so it
    // goes back to the composer for the user to decide.
    composer.unqueueToDraft(threadId);
  }
}

function announceRequest(request: PendingRequest): void {
  if (request.kind === "approval") {
    const title = requestTitle(request.detail, request.toolName);
    ui.announce(`Approval needed: ${title} ${requestSubject(request.detail, null)}`.trim(), true);
  } else if (request.kind === "question") {
    ui.announce("The agent has a question", true);
  } else {
    ui.announce("Approval needed: plan ready", true);
  }
}

function onThreadRemoved(threadId: string): void {
  composer.clearDraft(threadId);
  composer.takeQueued(threadId);
  if (useUiStore.getState().activeThreadId !== threadId) return;
  const next = Object.values(useEngineStore.getState().threads)
    .filter((thread) => thread.archivedAt === null)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (next) void openThread(next.id);
  else ui.set({ activeThreadId: null });
}

function isChangesShowing(): boolean {
  const state = useUiStore.getState();
  return state.inspectorOpen && state.inspectorTab === "changes";
}

// ── Threads ──────────────────────────────────────────────────────────────────

const loading = new Set<string>();

async function loadSnapshot(threadId: string): Promise<void> {
  if (loading.has(threadId)) return;
  loading.add(threadId);
  try {
    const snapshot = await api.call("threads.open", { threadId });
    useEngineStore.setState((state) => ({
      threads: { ...state.threads, [threadId]: snapshot.thread },
      caches: {
        ...state.caches,
        [threadId]: applyThreadSnapshot(state.caches[threadId], snapshot),
      },
    }));
  } catch (error) {
    ui.notify(errorMessage(error));
  } finally {
    loading.delete(threadId);
  }
  // Events buffered during the load may themselves have had a gap.
  if (useEngineStore.getState().caches[threadId]?.status === "stale") onCacheStale(threadId);
  // A turn may have ended while events were being buffered, in which case nobody acted on
  // the queue slot. Never send it blind: hand it back.
  if (!isBusy(threadId)) composer.unqueueToDraft(threadId);
}

/** Shows a thread: cached content appears at once, then the engine's snapshot replaces it. */
export async function openThread(threadId: string): Promise<void> {
  ui.set({ activeThreadId: threadId, sidebarOverlay: false });
  // The open thread is always visible in the sidebar, even if its project was collapsed.
  const projectId = useEngineStore.getState().threads[threadId]?.projectId;
  if (projectId && useUiStore.getState().collapsedProjects[projectId]) ui.toggleProject(projectId);
  useEngineStore.setState((state) =>
    state.caches[threadId]
      ? state
      : { caches: { ...state.caches, [threadId]: loadingThreadCache } },
  );
  void refreshGit(threadId, isChangesShowing());
  await loadSnapshot(threadId);
}

function activeProjectId(): string | null {
  const { threads, projects } = useEngineStore.getState();
  const activeId = useUiStore.getState().activeThreadId;
  const active = activeId === null ? undefined : threads[activeId];
  if (active) return active.projectId;
  return Object.values(projects).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0]?.id ?? null;
}

/** ⌘N. Reuses the thread on screen when it is still empty, rather than piling up blanks. */
export async function newThread(projectId: string | null = activeProjectId()): Promise<void> {
  if (projectId === null) {
    await openFolder();
    return;
  }
  const engine = useEngineStore.getState();
  const activeId = useUiStore.getState().activeThreadId;
  const active = activeId === null ? undefined : engine.threads[activeId];
  const cache = activeId === null ? undefined : engine.caches[activeId];
  if (active?.projectId === projectId && cache?.status === "ready" && cache.items.length === 0) {
    focusComposer();
    return;
  }
  const thread = await attempt(api.call("threads.create", { projectId }));
  if (!thread) return;
  useEngineStore.setState((state) => ({ threads: { ...state.threads, [thread.id]: thread } }));
  await openThread(thread.id);
  focusComposer();
}

/** ⌘O: pick a folder, add it as a project and start a thread in it. */
export async function openFolder(): Promise<void> {
  const path = await attempt(api.call("app.pickFolder", {}));
  if (!path) return;
  await addProject(path);
}

export async function addProject(path: string): Promise<void> {
  const project = await attempt(api.call("projects.add", { path }));
  if (!project) return;
  useEngineStore.setState((state) => ({ projects: { ...state.projects, [project.id]: project } }));
  await newThread(project.id);
}

export async function updateThread(changes: RpcParams<"threads.update">): Promise<void> {
  const thread = await attempt(api.call("threads.update", changes));
  if (!thread) return;
  useEngineStore.setState((state) => ({ threads: { ...state.threads, [thread.id]: thread } }));
}

export async function removeThread(threadId: string): Promise<void> {
  await attempt(api.call("threads.remove", { threadId }));
}

export async function removeProject(projectId: string): Promise<void> {
  await attempt(api.call("projects.remove", { projectId }));
}

export async function revealInFinder(path: string): Promise<void> {
  await attempt(api.call("app.revealInFinder", { path }));
}

export async function openInEditor(path: string, line?: number): Promise<void> {
  await attempt(api.call("app.openInEditor", line === undefined ? { path } : { path, line }));
}

// ── Turns ────────────────────────────────────────────────────────────────────

async function deliver(
  threadId: string,
  text: string,
  attachments: readonly Attachment[],
): Promise<boolean> {
  try {
    await api.call("turns.send", { threadId, text, attachments: [...attachments] });
    return true;
  } catch (error) {
    // Nothing was sent, so nothing may be lost: the text goes back to the composer.
    composer.restoreDraft(threadId, { text, attachments });
    ui.notify(errorMessage(error));
    return false;
  }
}

function isBusy(threadId: string): boolean {
  const status = useEngineStore.getState().threads[threadId]?.status;
  return status === "running" || status === "awaiting_input";
}

/** ↵ in the composer: sends, or — while a turn is running — fills the queue slot. */
export async function sendDraft(threadId: string): Promise<void> {
  const draft = composer.draft(threadId);
  if (isEmptyDraft(draft)) return;
  composer.clearDraft(threadId);
  if (isBusy(threadId)) {
    composer.enqueue(threadId, draft);
    return;
  }
  await deliver(threadId, draft.text.trim(), draft.attachments);
}

/** Sends text directly, bypassing the draft (Retry, slash commands the agent handles). */
export async function sendText(threadId: string, text: string): Promise<void> {
  await deliver(threadId, text, []);
}

export async function interruptTurn(threadId: string): Promise<void> {
  await attempt(api.call("turns.interrupt", { threadId }));
}

export async function respondToRequest(
  request: PendingRequest,
  response: RequestResponse,
): Promise<void> {
  if (request.kind === "approval" && response.kind === "approval" && request.itemId !== null) {
    composer.recordDecision(request.itemId, {
      decision: response.decision,
      feedback: response.feedback,
    });
  }
  await attempt(api.call("requests.respond", { requestId: request.id, response }));
}

// ── Settings and providers ───────────────────────────────────────────────────

export async function updateSettings(changes: Partial<Settings>): Promise<void> {
  const settings = await attempt(api.call("settings.update", changes));
  if (settings) useEngineStore.setState({ settings });
}

export async function refreshProviders(): Promise<void> {
  const providers = await attempt(api.call("providers.refresh", {}));
  if (providers) useEngineStore.setState({ providers });
}
