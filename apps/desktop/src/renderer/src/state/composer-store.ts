/**
 * Per-thread composer state: the draft being typed, the one queued follow-up, and the
 * approval decisions made this session (shown as a prefix on the answered step).
 */
import type { ApprovalDecision, Attachment } from "@omegacode/contracts";
import { create } from "zustand";

export interface Draft {
  text: string;
  attachments: readonly Attachment[];
}

export interface RecordedDecision {
  decision: ApprovalDecision;
  feedback: string | null;
}

interface ComposerState {
  drafts: Readonly<Record<string, Draft>>;
  /** One slot per thread: sent when the running turn completes. */
  queued: Readonly<Record<string, Draft>>;
  /** Keyed by the tool call's item id. */
  decisions: Readonly<Record<string, RecordedDecision>>;
}

export const EMPTY_DRAFT: Draft = { text: "", attachments: [] };

const initial: ComposerState = { drafts: {}, queued: {}, decisions: {} };

export const useComposerStore = create<ComposerState>(() => initial);

export function resetComposerStore(): void {
  useComposerStore.setState(initial, true);
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}

export function isEmptyDraft(draft: Draft): boolean {
  return draft.text.trim() === "" && draft.attachments.length === 0;
}

function joinText(first: string, second: string): string {
  if (first.trim() === "") return second;
  if (second.trim() === "") return first;
  return `${first}\n\n${second}`;
}

function merge(first: Draft, second: Draft): Draft {
  return {
    text: joinText(first.text, second.text),
    attachments: [...first.attachments, ...second.attachments],
  };
}

export const composer = {
  draft(threadId: string): Draft {
    return useComposerStore.getState().drafts[threadId] ?? EMPTY_DRAFT;
  },
  setText(threadId: string, text: string): void {
    useComposerStore.setState((state) => ({
      drafts: {
        ...state.drafts,
        [threadId]: { ...(state.drafts[threadId] ?? EMPTY_DRAFT), text },
      },
    }));
  },
  addAttachments(threadId: string, attachments: readonly Attachment[]): void {
    useComposerStore.setState((state) => {
      const draft = state.drafts[threadId] ?? EMPTY_DRAFT;
      const known = new Set(draft.attachments.map((attachment) => attachment.path));
      const fresh = attachments.filter((attachment) => !known.has(attachment.path));
      return {
        drafts: {
          ...state.drafts,
          [threadId]: { ...draft, attachments: [...draft.attachments, ...fresh] },
        },
      };
    });
  },
  removeAttachment(threadId: string, path: string): void {
    useComposerStore.setState((state) => {
      const draft = state.drafts[threadId] ?? EMPTY_DRAFT;
      return {
        drafts: {
          ...state.drafts,
          [threadId]: {
            ...draft,
            attachments: draft.attachments.filter((attachment) => attachment.path !== path),
          },
        },
      };
    });
  },
  clearDraft(threadId: string): void {
    useComposerStore.setState((state) => ({ drafts: without(state.drafts, threadId) }));
  },
  restoreDraft(threadId: string, draft: Draft): void {
    useComposerStore.setState((state) => ({
      drafts: { ...state.drafts, [threadId]: merge(draft, state.drafts[threadId] ?? EMPTY_DRAFT) },
    }));
  },

  /** Puts the draft in the queue slot; a second one is appended to the first. */
  enqueue(threadId: string, draft: Draft): void {
    useComposerStore.setState((state) => {
      const existing = state.queued[threadId];
      return {
        queued: { ...state.queued, [threadId]: existing ? merge(existing, draft) : draft },
      };
    });
  },
  takeQueued(threadId: string): Draft | null {
    const queued = useComposerStore.getState().queued[threadId] ?? null;
    if (queued) {
      useComposerStore.setState((state) => ({ queued: without(state.queued, threadId) }));
    }
    return queued;
  },
  /** `Edit` on the queued chip, and what Stop does: the text returns to the composer unsent. */
  unqueueToDraft(threadId: string): void {
    const queued = composer.takeQueued(threadId);
    if (queued) composer.restoreDraft(threadId, queued);
  },

  recordDecision(itemId: string, decision: RecordedDecision): void {
    useComposerStore.setState((state) => ({
      decisions: { ...state.decisions, [itemId]: decision },
    }));
  },
};
