import type { ModelSession } from './types';

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

// Bound one piece of work, including implementations that are slow to honor AbortSignal.
export async function withTimeout<T>(
  parent: AbortSignal,
  milliseconds: number,
  task: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  parent.throwIfAborted();
  const timeout = new AbortController();
  const signal = AbortSignal.any([parent, timeout.signal]);
  const timer = setTimeout(
    () =>
      timeout.abort(
        new DOMException('The local model timed out. Try a shorter request.', 'TimeoutError'),
      ),
    milliseconds,
  );
  try {
    return await abortable(task(signal), signal);
  } finally {
    clearTimeout(timer);
    timeout.abort();
  }
}

// Bound both cloning and inference. The clone never outlives its task.
export async function withSession<T>(
  base: ModelSession,
  parent: AbortSignal,
  milliseconds: number,
  task: (session: ModelSession, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  let session: ModelSession | undefined;
  try {
    return await withTimeout(parent, milliseconds, async (signal) => {
      const clone = await base.clone({ signal });
      if (signal.aborted) {
        clone.destroy();
        signal.throwIfAborted();
      }
      session = clone;
      return task(clone, signal);
    });
  } finally {
    session?.destroy();
  }
}
