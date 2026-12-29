import { describe, expect, it, vi } from 'vitest';
import { forgetInFlight, shareInFlight } from './inFlight';

/** Promise that the test resolves from outside. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('shareInFlight', () => {
  it('teilt eine laufende Anfrage', async () => {
    const gate = deferred<number>();
    const start = vi.fn(() => gate.promise);
    const first = shareInFlight('a', start);
    const second = shareInFlight('a', start);
    gate.resolve(7);
    await expect(first).resolves.toBe(7);
    await expect(second).resolves.toBe(7);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('fragt neu, sobald die Anfrage fertig ist', async () => {
    const start = vi.fn(async () => 1);
    await shareInFlight('b', start);
    await shareInFlight('b', start);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('trennt nach Schlüssel', async () => {
    const start = vi.fn(async () => 1);
    await Promise.all([shareInFlight('c1', start), shareInFlight('c2', start)]);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('gibt Fehler an alle weiter und räumt danach auf', async () => {
    const gate = deferred<number>();
    const start = vi.fn(() => gate.promise);
    const first = shareInFlight('d', start);
    const second = shareInFlight('d', start);
    gate.reject(new Error('kaputt'));
    await expect(first).rejects.toThrow('kaputt');
    await expect(second).rejects.toThrow('kaputt');
    await expect(shareInFlight('d', async () => 2)).resolves.toBe(2);
  });

  it('fängt auch Fehler ab, die beim Starten fliegen', async () => {
    await expect(
      shareInFlight('e', () => {
        throw new Error('sofort');
      }),
    ).rejects.toThrow('sofort');
  });

  it('startet nach forgetInFlight eine frische Anfrage', async () => {
    const gate = deferred<string>();
    const stale = shareInFlight('f', () => gate.promise);
    forgetInFlight('f');
    const fresh = shareInFlight('f', async () => 'neu');
    await expect(fresh).resolves.toBe('neu');
    gate.resolve('alt');
    await expect(stale).resolves.toBe('alt');
    // The old request must not delete the new one's entry and must leave nothing behind
    const again = vi.fn(async () => 'wieder');
    await shareInFlight('f', again);
    expect(again).toHaveBeenCalledTimes(1);
  });
});
