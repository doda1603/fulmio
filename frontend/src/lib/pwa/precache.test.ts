import { describe, expect, it, vi } from 'vitest';
import { expiredPrecacheKeys, fillPrecache } from './precache';

const APP = 'https://app.test';

function fakeCache(keys: string[] = []) {
  const store = new Map<string, Response | null>(keys.map((key) => [key, null]));
  return {
    store,
    keys: async () => [...store.keys()].map((url) => ({ url }) as Request),
    put: async (key: RequestInfo | URL, response: Response) => void store.set(String(key), response)
  };
}

const answer = (init: Partial<Response> = {}) => ({ ok: true, redirected: false, ...init }) as Response;

describe('fillPrecache', () => {
  it('lädt nur, was noch fehlt', async () => {
    const cache = fakeCache([`${APP}/a.js`]);
    const load = vi.fn(async () => answer());
    await fillPrecache(new Map([[`${APP}/a.js`, `${APP}/a.js`], [`${APP}/b.js`, `${APP}/b.js`]]), cache, load);
    expect(load.mock.calls.map(([url]: unknown[]) => url)).toEqual([`${APP}/b.js`]);
    expect([...cache.store.keys()]).toEqual([`${APP}/a.js`, `${APP}/b.js`]);
  });

  it('holt Dateien ohne Hash unter ihrer Revision und am Browser-Cache vorbei', async () => {
    const key = `${APP}/index.html?__WB_REVISION__=2`;
    const cache = fakeCache([`${APP}/index.html?__WB_REVISION__=1`]);
    const load = vi.fn(async (_url: string, _init: RequestInit) => answer());
    await fillPrecache(new Map([[`${APP}/index.html`, key], [`${APP}/b.js`, `${APP}/b.js`]]), cache, load);
    expect(load).toHaveBeenCalledWith(key, expect.objectContaining({ cache: 'reload' }));
    expect(load).toHaveBeenCalledWith(`${APP}/b.js`, expect.objectContaining({ cache: 'default' }));
    expect(cache.store.has(key)).toBe(true);
  });

  it('lädt mehrere gleichzeitig, aber nie mehr als erlaubt', async () => {
    let running = 0;
    let most = 0;
    const load = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return answer();
    };
    const urls = new Map(Array.from({ length: 20 }, (_, i) => [`${APP}/${i}.js`, `${APP}/${i}.js`] as const));
    const cache = fakeCache();
    await fillPrecache(urls, cache, load, 4);
    expect(most).toBe(4);
    expect(cache.store.size).toBe(20);
  });

  it('merkt sich keine Fehlerseiten und keine Weiterleitungen', async () => {
    const cache = fakeCache();
    const load = async (url: string) => (url.endsWith('a.js') ? answer({ ok: false }) : answer({ redirected: true }));
    await fillPrecache(new Map([[`${APP}/a.js`, `${APP}/a.js`], [`${APP}/b.js`, `${APP}/b.js`]]), cache, load);
    expect(cache.store.size).toBe(0);
  });

  it('gibt ohne Netz schnell auf und wirft nicht', async () => {
    const load = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const urls = new Map(Array.from({ length: 50 }, (_, i) => [`${APP}/${i}.js`, `${APP}/${i}.js`] as const));
    await expect(fillPrecache(urls, fakeCache(), load, 4)).resolves.toBeUndefined();
    expect(load.mock.calls.length).toBeLessThanOrEqual(4);
  });
});

describe('expiredPrecacheKeys', () => {
  const old = `${APP}/_app/immutable/chunks/old.js`;
  const older = `${APP}/_app/immutable/chunks/older.js`;
  const now = `${APP}/_app/immutable/chunks/now.js`;
  const oldShell = `${APP}/index.html?__WB_REVISION__=1`;

  it('behält die Dateien der Version davor für noch offene Seiten', () => {
    expect(expiredPrecacheKeys([older, old, now, oldShell], new Set([now]), new Set([old, oldShell]))).toEqual([older, oldShell]);
  });

  it('behält beim ersten Mal alle Dateien mit Hash, weil die Version davor unbekannt ist', () => {
    expect(expiredPrecacheKeys([older, old, now, oldShell], new Set([now]), null)).toEqual([oldShell]);
  });
});
