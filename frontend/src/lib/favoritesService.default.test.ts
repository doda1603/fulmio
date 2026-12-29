import { afterEach, describe, expect, it, vi } from 'vitest';
import { FavoritesService } from './favoritesService';

vi.mock('./authService', () => ({ authService: { getAuthHeaders: () => ({}) } }));

describe('FavoritesService.getDefaultFavorite', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const stubFetch = (impl: () => Promise<Response>) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(impl));
  };

  it('liefert den Favoriten', async () => {
    stubFetch(async () =>
      new Response(JSON.stringify({ id: 'f1', name: 'Berlin', latitude: 52.5, longitude: 13.4, created_at: '2026-01-01' })),
    );
    const fav = await FavoritesService.getDefaultFavorite();
    expect(fav?.id).toBe('f1');
    expect(fav?.location.name).toBe('Berlin');
  });

  it('liefert null bei 404 (kein Standard-Favorit)', async () => {
    stubFetch(async () => new Response(JSON.stringify({ error: 'No default favorite found' }), { status: 404 }));
    await expect(FavoritesService.getDefaultFavorite()).resolves.toBeNull();
  });

  it('liefert null bei leerer Antwort', async () => {
    stubFetch(async () => new Response('null'));
    await expect(FavoritesService.getDefaultFavorite()).resolves.toBeNull();
  });

  it('wirft bei Serverfehler', async () => {
    stubFetch(async () => new Response('Bad Gateway', { status: 502 }));
    await expect(FavoritesService.getDefaultFavorite()).rejects.toThrow('HTTP 502');
  });

  it('wirft bei Netzfehler', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(FavoritesService.getDefaultFavorite()).rejects.toThrow('Failed to fetch');
  });
});
