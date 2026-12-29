// Helpers for the precache in service-worker.ts, free of Workbox and worker globals so they can be tested.

const PARALLEL_DOWNLOADS = 8;
const HASHED_ASSET = '/_app/immutable/';

/**
 * Loads everything the new version needs and the cache does not have yet, several files at a time.
 *
 * Workbox precaches strictly one after the other. Every build renames around 80 files, and on a
 * phone that took so long that closing the app aborted the installation again and again. This runs
 * before Workbox's own installation, which then finds the files in the cache. It may therefore
 * fail silently: whatever is missing, Workbox loads itself and reports.
 *
 * @param urls URL to cache key, as in `PrecacheController.getURLsToCacheKeys()`
 */
export async function fillPrecache(
  urls: ReadonlyMap<string, string>,
  cache: Pick<Cache, 'keys' | 'put'>,
  load: (url: string, init: RequestInit) => Promise<Response>,
  parallel = PARALLEL_DOWNLOADS
): Promise<void> {
  const cached = new Set((await cache.keys()).map((request) => request.url));
  const missing = [...urls].filter(([, cacheKey]) => !cached.has(cacheKey));
  let failed = false;

  async function worker() {
    for (let next = missing.shift(); next && !failed; next = missing.shift()) {
      const [url, cacheKey] = next;
      try {
        // Files without a hash in their name carry their revision in the cache key. Asking for
        // exactly that address also gets past a CDN that still holds the previous version.
        const response = await load(cacheKey, {
          cache: url === cacheKey ? 'default' : 'reload',
          credentials: 'same-origin'
        });
        if (response.ok && !response.redirected) await cache.put(cacheKey, response);
      } catch {
        failed = true;
      }
    }
  }

  await Promise.all(Array.from({ length: parallel }, worker));
}

/**
 * What may go once a new version has taken over. The hashed files of the version before stay: A
 * page that is still open runs on it and loads parts of it later, and the server has already
 * dropped them.
 *
 * @param previous Cache keys of the version before, null if nobody has written them down yet
 */
export function expiredPrecacheKeys(
  cached: readonly string[],
  current: ReadonlySet<string>,
  previous: ReadonlySet<string> | null
): string[] {
  return cached.filter((key) => {
    if (current.has(key)) return false;
    return !(key.includes(HASHED_ASSET) && (previous === null || previous.has(key)));
  });
}
