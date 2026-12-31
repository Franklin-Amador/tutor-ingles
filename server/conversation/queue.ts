/** Sentences produced by the language model, consumed by the voice at its own pace. */
export function createQueue<T>() {
  const items: T[] = [];
  let closed = false;
  let failure: unknown = null;
  let wake: (() => void) | null = null;
  const notify = () => wake?.();
  return {
    push(item: T) {
      items.push(item);
      notify();
    },
    close(error?: unknown) {
      closed = true;
      failure = error ?? null;
      notify();
    },
    async next(): Promise<T | null> {
      for (;;) {
        if (items.length) return items.shift()!;
        if (closed) {
          if (failure) throw failure;
          return null;
        }
        await new Promise<void>((done) => (wake = done));
        wake = null;
      }
    },
  };
}
export type Queue<T> = ReturnType<typeof createQueue<T>>;
