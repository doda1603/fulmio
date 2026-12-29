import { afterEach, describe, expect, it, vi } from 'vitest';
import { FavoritesService } from './favoritesService';

vi.mock('./authService', () => ({ authService: { getAuthHeaders: () => ({}) } }));

const row = (id: string, name: string) => ({ id, name, latitude: 50, longitude: 8, created_at: '2026-01-01' });

describe('FavoritesService.getFavorites', () => {
  afterEach(async () => {
    vi.useRealTimers();
    // A change clears what was remembered for the next test
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    await FavoritesService.setDefaultFavorite('reset').catch(() => {});
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const stubList = (...lists: unknown[][]) => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method) return new Response('{}');
      const reads = fetchMock.mock.calls.filter(([, i]) => !i?.method).length;
      return new Response(JSON.stringify(lists[Math.min(reads - 1, lists.length - 1)]));
    });
    vi.stubGlobal('fetch', fetchMock);
    const reads = () => fetchMock.mock.calls.filter(([, i]) => !i?.method).length;
    return { fetchMock, reads };
  };

  it('teilt gleichzeitige Abrufe und merkt die Liste kurz', async () => {
    const { reads } = stubList([row('a', 'Berlin')]);
    const [first, second] = await Promise.all([FavoritesService.getFavorites(), FavoritesService.getFavorites()]);
    expect(first.map((f) => f.id)).toEqual(['a']);
    expect(second.map((f) => f.id)).toEqual(['a']);
    // isFavorite does not load the list again
    await expect(FavoritesService.isFavorite(first[0].location)).resolves.toBe(true);
    expect(reads()).toBe(1);
  });

  it('gibt jedem Aufrufer eigene Objekte', async () => {
    stubList([row('a', 'Berlin')]);
    const first = await FavoritesService.getFavorites();
    first[0].location.name = 'verändert';
    first.pop();
    const second = await FavoritesService.getFavorites();
    expect(second).toHaveLength(1);
    expect(second[0].location.name).toBe('Berlin');
  });

  it('fragt nach zehn Sekunden neu', async () => {
    vi.useFakeTimers();
    const { reads } = stubList([row('a', 'Berlin')], [row('a', 'Berlin'), row('b', 'Hamburg')]);
    await FavoritesService.getFavorites();
    await vi.advanceTimersByTimeAsync(10_001);
    expect((await FavoritesService.getFavorites()).map((f) => f.id)).toEqual(['a', 'b']);
    expect(reads()).toBe(2);
  });

  it('liest nach einer Änderung frisch', async () => {
    const { reads } = stubList([row('a', 'Berlin')], [row('a', 'Berlin'), row('b', 'Hamburg')]);
    await FavoritesService.getFavorites();
    await FavoritesService.removeFavorite('x');
    expect((await FavoritesService.getFavorites()).map((f) => f.id)).toEqual(['a', 'b']);
    expect(reads()).toBe(2);
  });

  it('merkt keine Antwort, die vor einer Änderung losging', async () => {
    let release!: (r: Response) => void;
    const slow = new Promise<Response>((resolve) => (release = resolve));
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method) return new Response('{}');
      const reads = fetchMock.mock.calls.filter(([, i]) => !i?.method).length;
      return reads === 1 ? slow : new Response(JSON.stringify([row('a', 'Berlin'), row('b', 'Hamburg')]));
    });
    vi.stubGlobal('fetch', fetchMock);

    const stale = FavoritesService.getFavorites();
    await FavoritesService.removeFavorite('x');
    release(new Response(JSON.stringify([row('a', 'Berlin')])));
    expect((await stale).map((f) => f.id)).toEqual(['a']);
    // The next request asks the server and gets the new state
    expect((await FavoritesService.getFavorites()).map((f) => f.id)).toEqual(['a', 'b']);
  });

  it('merkt keinen Fehlschlag als leere Liste', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method) return new Response('{}');
      const reads = fetchMock.mock.calls.filter(([, i]) => !i?.method).length;
      return reads === 1 ? new Response('kaputt', { status: 502 }) : new Response(JSON.stringify([row('a', 'Berlin')]));
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(FavoritesService.getFavorites()).resolves.toEqual([]);
    expect((await FavoritesService.getFavorites()).map((f) => f.id)).toEqual(['a']);
  });
});
