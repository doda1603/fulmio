import { t } from '@lingui/core/macro';
import { config } from './config';
import { authService } from './authService';
import { whyNot } from './net/whyNot';

export type ForexRate = {
  pair: string;
  rate: number;
  timestamp?: number;
};

// Local cache for forex rates (24h TTL, same as backend)
const FOREX_CACHE_PREFIX = 'forex_rate_';
const FOREX_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours in ms

function getCachedRate(pair: string): ForexRate | null {
  try {
    const cached = localStorage.getItem(FOREX_CACHE_PREFIX + pair);
    if (!cached) return null;
    const { rate, timestamp, cachedAt } = JSON.parse(cached);
    if (Date.now() - cachedAt > FOREX_CACHE_TTL) {
      localStorage.removeItem(FOREX_CACHE_PREFIX + pair);
      return null;
    }
    return { pair, rate, timestamp };
  } catch {
    return null;
  }
}

function setCachedRate(pair: string, rate: number, timestamp?: number): void {
  try {
    localStorage.setItem(FOREX_CACHE_PREFIX + pair, JSON.stringify({
      rate,
      timestamp,
      cachedAt: Date.now(),
    }));
  } catch {
    // Ignore storage errors
  }
}

// The route is public and always speaks German, everybody else gets these
const NO_RATE = t`Für dieses Währungspaar gibt es keinen Kurs.`;
const NO_RATES = t`Die Wechselkurse sind gerade nicht zu bekommen. Bitte später noch einmal.`;

export const forexService = {
  async getLive(pairs: string[], forceRefresh = false): Promise<ForexRate[]> {
    // Check cache first (unless force refresh)
    if (!forceRefresh) {
      const cached: ForexRate[] = [];
      const uncached: string[] = [];
      for (const pair of pairs) {
        const c = getCachedRate(pair.toUpperCase());
        if (c) {
          cached.push(c);
        } else {
          uncached.push(pair);
        }
      }
      // If all pairs are cached, return immediately
      if (uncached.length === 0 && cached.length > 0) {
        console.info('[ForexCache] All rates from cache');
        return cached;
      }
      // If some are cached but not all, only fetch the uncached ones
      if (uncached.length > 0 && uncached.length < pairs.length) {
        const fetched = await this.fetchFromBackend(uncached);
        return [...cached, ...fetched];
      }
    }
    
    return this.fetchFromBackend(pairs);
  },

  async fetchFromBackend(pairs: string[]): Promise<ForexRate[]> {
    const qs = pairs.join(',');
    const resp = await fetch(`${config.apiBaseUrl}/forex/live?pairs=${qs}`, {
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
        ...authService.getAuthHeaders()
      }
    }).catch(() => null);
    if (!resp?.ok) {
      throw new Error(await whyNot(resp, resp?.status === 404 ? NO_RATE : NO_RATES));
    }
    const data = await resp.json() as any;
    const ratesObj = data?.rates || {};
    const results: ForexRate[] = [];
    for (const k of Object.keys(ratesObj)) {
      const entry = ratesObj[k];
      if (entry && typeof entry.rate === 'number') {
        results.push({ pair: k, rate: entry.rate, timestamp: entry.timestamp });
        // Store in cache
        setCachedRate(k, entry.rate, entry.timestamp);
      }
    }
    if (results.length === 0) {
      throw new Error(NO_RATE);
    }
    return results;
  },

  async getRateWithMeta(base: string, quote: string, forceRefresh = false): Promise<{ rate: number; timestamp?: number; pair: string }> {
    const direct = `${base}${quote}`.toUpperCase();
    const res = await this.getLive([direct], forceRefresh);
    const d = res.find(r => r.pair === direct);
    if (d) return { rate: d.rate, timestamp: d.timestamp, pair: direct };
    throw new Error(NO_RATE);
  },

  async getRate(base: string, quote: string, forceRefresh = false): Promise<number> {
    const direct = `${base}${quote}`.toUpperCase();
    const res = await this.getLive([direct], forceRefresh);
    const d = res.find(r => r.pair === direct);
    if (d) return d.rate;
    throw new Error(NO_RATE);
  }
};

// User-specific favorites and selection
export type ForexFavorite = { id: number; user_id: string; base: string; quote: string; created_at: string };
export type ForexSelection = { user_id: string; last_base: string; last_quote: string; updated_at: string };

export const forexUserService = {
  async listFavorites(): Promise<ForexFavorite[]> {
    const resp = await fetch(`${config.apiBaseUrl}/forex/favorites`, {
      headers: {
        ...authService.getAuthHeaders(),
        Accept: 'application/json'
      },
      credentials: 'include'
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return Array.isArray(data?.favorites) ? data.favorites : [];
  },

  async addFavorite(base: string, quote: string): Promise<number> {
    const resp = await fetch(`${config.apiBaseUrl}/forex/favorites`, {
      method: 'POST',
      headers: {
        ...authService.getAuthHeaders(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ base, quote }),
      credentials: 'include'
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return data?.id as number;
  },

  async deleteFavorite(id: number): Promise<void> {
    const resp = await fetch(`${config.apiBaseUrl}/forex/favorites/${id}`, {
      method: 'DELETE',
      headers: authService.getAuthHeaders(),
      credentials: 'include'
    });
    if (!resp.ok && resp.status !== 204) throw new Error(`HTTP ${resp.status}`);
  },

  async getSelection(): Promise<ForexSelection | null> {
    const resp = await fetch(`${config.apiBaseUrl}/forex/selection`, {
      headers: authService.getAuthHeaders(),
      credentials: 'include'
    });
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return data?.selection ?? null;
  },

  async upsertSelection(base: string, quote: string): Promise<void> {
    const resp = await fetch(`${config.apiBaseUrl}/forex/selection`, {
      method: 'PUT',
      headers: {
        ...authService.getAuthHeaders(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ base, quote }),
      credentials: 'include'
    });
    if (!resp.ok && resp.status !== 204) throw new Error(`HTTP ${resp.status}`);
  },
  async getSortMode(): Promise<'newest'|'alpha'> {
    const resp = await fetch(`${config.apiBaseUrl}/forex/prefs/sort`, {
      headers: authService.getAuthHeaders(),
      credentials: 'include'
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const mode = data?.sort_mode;
    return mode === 'alpha' ? 'alpha' : 'newest';
  },
  async setSortMode(mode: 'newest'|'alpha'): Promise<void> {
    const resp = await fetch(`${config.apiBaseUrl}/forex/prefs/sort`, {
      method: 'PUT',
      headers: { ...authService.getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
      credentials: 'include'
    });
    if (!resp.ok && resp.status !== 204) throw new Error(`HTTP ${resp.status}`);
  }
};
