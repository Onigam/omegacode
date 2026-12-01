/**
 * Reconciles streamed text with the snapshots that follow it, so each piece of assistant
 * text or reasoning becomes exactly one timeline item.
 *
 * Claude Code reports a text block twice: as stream deltas (addressed by the block's index
 * in the API response) and then as an `assistant` snapshot message that carries just that
 * one block (so its position in the snapshot is always 0). The two are matched by counting:
 * the n-th text block streamed for a message and the n-th text block snapshotted for it
 * share the key `<message id>:text:<n>`. Thinking blocks are counted separately.
 */
import type { ProviderEvent } from "../port.ts";

export type TextKind = "text" | "thinking";

interface OpenBlock {
  key: string;
  channel: "assistant" | "reasoning";
  text: string;
}

interface Entry {
  streamed: string;
  /** Text of the last `text.done` emitted for the key; null before the first. */
  done: string | null;
}

export interface TextStream {
  /** A new API response started streaming; blocks left open by the previous one are closed. */
  messageStart(messageId: string): ProviderEvent[];
  blockStart(index: number, kind: TextKind, initialText: string): ProviderEvent[];
  blockDelta(index: number, delta: string): ProviderEvent[];
  blockStop(index: number): ProviderEvent[];
  /** A completed block from an `assistant` snapshot message. */
  snapshot(messageId: string, kind: TextKind, text: string): ProviderEvent[];
  /** End of turn: closes blocks whose end never arrived and forgets the turn's keys. */
  flush(): ProviderEvent[];
}

export function createTextStream(): TextStream {
  let messageId: string | null = null;
  const open = new Map<number, OpenBlock>();
  const streamOrdinals = new Map<string, number>();
  const snapshotOrdinals = new Map<string, number>();
  const entries = new Map<string, Entry>();

  const nextKey = (ordinals: Map<string, number>, id: string, kind: TextKind) => {
    const counter = `${id}:${kind}`;
    const ordinal = ordinals.get(counter) ?? 0;
    ordinals.set(counter, ordinal + 1);
    return `${counter}:${ordinal}`;
  };

  const entryFor = (key: string): Entry => {
    let entry = entries.get(key);
    if (!entry) {
      entry = { streamed: "", done: null };
      entries.set(key, entry);
    }
    return entry;
  };

  const append = (block: OpenBlock, delta: string): ProviderEvent[] => {
    if (delta === "") return [];
    block.text += delta;
    entryFor(block.key).streamed = block.text;
    return [{ type: "text.delta", key: block.key, channel: block.channel, delta }];
  };

  /** Emits `text.done` unless the same final text was already announced for the key. */
  const finish = (key: string, channel: OpenBlock["channel"], text: string): ProviderEvent[] => {
    const entry = entryFor(key);
    const finalText = text !== "" ? text : entry.streamed;
    if (finalText === "" || entry.done === finalText) return [];
    entry.done = finalText;
    return [{ type: "text.done", key, channel, text: finalText }];
  };

  const closeOpenBlocks = (): ProviderEvent[] => {
    const events: ProviderEvent[] = [];
    for (const block of open.values()) events.push(...finish(block.key, block.channel, block.text));
    open.clear();
    return events;
  };

  return {
    messageStart(id) {
      const events = closeOpenBlocks();
      messageId = id;
      return events;
    },
    blockStart(index, kind, initialText) {
      if (messageId === null) return [];
      const block: OpenBlock = {
        key: nextKey(streamOrdinals, messageId, kind),
        channel: kind === "text" ? "assistant" : "reasoning",
        text: "",
      };
      open.set(index, block);
      return append(block, initialText);
    },
    blockDelta(index, delta) {
      const block = open.get(index);
      return block ? append(block, delta) : [];
    },
    blockStop(index) {
      const block = open.get(index);
      if (!block) return [];
      open.delete(index);
      return finish(block.key, block.channel, block.text);
    },
    snapshot(id, kind, text) {
      const key = nextKey(snapshotOrdinals, id, kind);
      // The snapshot is authoritative: a block still open under this key is done with.
      for (const [index, block] of open) {
        if (block.key === key) open.delete(index);
      }
      return finish(key, kind === "text" ? "assistant" : "reasoning", text);
    },
    flush() {
      const events = closeOpenBlocks();
      messageId = null;
      streamOrdinals.clear();
      snapshotOrdinals.clear();
      entries.clear();
      return events;
    },
  };
}
