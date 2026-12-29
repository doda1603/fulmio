// Several parts of the app request the same thing while loading (session, favorites, push status).
// While a request is running, further callers get its result instead of starting a second
// one. Nothing is remembered: once the request is done, the next call asks again.

const pending = new Map<string, Promise<unknown>>();

/** Runs `start` only if no request is already running under `key`. */
export function shareInFlight<T>(key: string, start: () => Promise<T>): Promise<T> {
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const promise: Promise<T> = (async () => start())().finally(() => {
    if (pending.get(key) === promise) pending.delete(key);
  });
  pending.set(key, promise);
  return promise;
}

/**
 * After a change on the server: whoever reads now should not get the response of a request
 * that went out before the change.
 */
export function forgetInFlight(key: string): void {
  pending.delete(key);
}
