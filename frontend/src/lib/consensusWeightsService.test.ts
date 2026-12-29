import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from './store';

vi.mock('./authService', () => ({ authService: { getAuthHeaders: () => ({}) } }));
vi.mock('./ui/toast', () => ({ toast: { error: vi.fn() } }));

import {
  apiGet,
  applyCustomPercents,
  CONSENSUS_WEIGHTS_TIMEOUT_MS,
  consensusWeightsStore,
  loadConsensusWeightsForLocation,
} from './consensusWeightsService';
import { toast } from './ui/toast';

const percents = { auto: 40, ecmwf: 40, gfs: 20 };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Konsens-Gewichte speichern', () => {
  it('speichert eine ausstehende Änderung beim schnellen Ortswechsel für den alten Ort', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'PUT' ? jsonResponse({ mode: 'custom' }) : jsonResponse({ mode: 'standard' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await loadConsensusWeightsForLocation(53.55, 9.99, 'Hamburg');
    applyCustomPercents(percents);
    // Switch within the 400 ms waiting time
    await loadConsensusWeightsForLocation(48.14, 11.58, 'München');

    const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(puts).toHaveLength(1);
    const body = JSON.parse(String(puts[0][1]!.body));
    expect(body).toMatchObject({ lat: 53.55, lon: 9.99, location_name: 'Hamburg' });
    expect(body.segments[0].weights).toEqual(percents);
    expect(get(consensusWeightsStore).locationName).toBe('München');
    expect(get(consensusWeightsStore).mode).toBe('standard');
  });

  it('zeigt bei einem Speicherfehler einen Toast', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'PUT' ? jsonResponse({ error: 'kaputt' }, 500) : jsonResponse({ mode: 'standard' }),
      ),
    );

    await loadConsensusWeightsForLocation(52.52, 13.4, 'Berlin');
    applyCustomPercents(percents);
    await vi.advanceTimersByTimeAsync(500);

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(get(consensusWeightsStore).saving).toBe(false);
  });
});

describe('apiGet', () => {
  function hangingFetch() {
    return vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
  }

  it('bricht nach dem Timeout ab', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hangingFetch());

    const promise = apiGet(50, 8);
    const assertion = expect(promise).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(CONSENSUS_WEIGHTS_TIMEOUT_MS);
    await assertion;
    expect(CONSENSUS_WEIGHTS_TIMEOUT_MS).toBe(8000);
  });

  it('fällt nach dem Timeout auf die Standardgewichte zurück', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hangingFetch());

    const loading = loadConsensusWeightsForLocation(51.34, 12.37, 'Leipzig');
    expect(get(consensusWeightsStore).ready).toBe(false);
    await vi.advanceTimersByTimeAsync(CONSENSUS_WEIGHTS_TIMEOUT_MS);
    await loading;

    const state = get(consensusWeightsStore);
    expect(state.ready).toBe(true);
    expect(state.mode).toBe('standard');
    expect(state.locationName).toBe('Leipzig');
  });
});
