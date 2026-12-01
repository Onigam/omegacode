/**
 * An async-iterable queue: the SDK reads the session's user messages from it for as long as
 * the query lives, and each `startTurn` pushes one.
 */
export interface InputQueue<T> extends AsyncIterable<T> {
  push(value: T): void;
  /** Ends the stream. Values already queued are still delivered; later pushes are dropped. */
  end(): void;
  readonly ended: boolean;
}

export function createInputQueue<T>(): InputQueue<T> {
  // Boxed so a queued `undefined` is still distinguishable from an empty queue.
  const buffered: Array<{ value: T }> = [];
  const waiting: Array<(result: IteratorResult<T>) => void> = [];
  let ended = false;

  const finished = (): IteratorResult<T> => ({ done: true, value: undefined });

  const end = () => {
    if (ended) return;
    ended = true;
    for (const resolve of waiting.splice(0)) resolve(finished());
  };

  return {
    get ended() {
      return ended;
    },
    push(value) {
      if (ended) return;
      const resolve = waiting.shift();
      if (resolve) resolve({ done: false, value });
      else buffered.push({ value });
    },
    end,
    [Symbol.asyncIterator]() {
      return {
        next() {
          const entry = buffered.shift();
          if (entry) return Promise.resolve({ done: false, value: entry.value });
          if (ended) return Promise.resolve(finished());
          return new Promise<IteratorResult<T>>((resolve) => waiting.push(resolve));
        },
        return() {
          end();
          return Promise.resolve(finished());
        },
      };
    },
  };
}
