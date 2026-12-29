import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOfficialWarnings, type OfficialWeatherWarning } from './officialWarnings';
import { applyOfficialHazards } from './mergeOfficialHazards';
import type { WeatherData } from '../weatherService';

vi.mock('../authService', () => ({ authService: {} }));

const warning = (id: string, headline: string): OfficialWeatherWarning => ({
  id,
  headline,
  description: '',
  event: 'GEWITTER',
  severity: 'Moderate',
  urgency: 'Immediate',
  onset: '',
  expires: '',
  source: 'DWD',
  official: true,
});

describe('fetchOfficialWarnings', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('liefert die Warnungen bei Erfolg', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ warnings: [warning('a', 'X')] }))));
    await expect(fetchOfficialWarnings(52.5, 13.4)).resolves.toHaveLength(1);
  });

  it('wirft bei Serverfehler statt „keine Warnungen“ zu melden', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })));
    await expect(fetchOfficialWarnings(52.5, 13.4)).rejects.toThrow('502');
  });

  it('bricht nach dem Timeout ab', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      ),
    );
    const p = fetchOfficialWarnings(52.5, 13.4, undefined, 8000);
    const assertion = expect(p).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(8000);
    await assertion;
  });

  it('reicht den Abbruch des Aufrufers weiter', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }),
      ),
    );
    const ctrl = new AbortController();
    const p = fetchOfficialWarnings(52.5, 13.4, ctrl.signal, 8000);
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('applyOfficialHazards', () => {
  const data = {
    location: { latitude: 52.5, longitude: 13.4 },
    hazards: [{ id: 'm', level: 'watch', title: 'Gewitter', description: '', icon: 'cloud-lightning' }],
  } as unknown as WeatherData;

  it('stellt amtliche Warnungen vor die Modellgefahren, ohne Titel doppelt', () => {
    const out = applyOfficialHazards(data, [warning('1', 'Amtliche WARNUNG vor STURMBÖEN'), warning('2', 'gewitter')]);
    expect(out.hazards?.map((h) => h.id)).toEqual(['dwd-cap-1', 'm']);
    expect(data.hazards).toHaveLength(1);
  });

  it('lässt die Daten ohne Warnungen unverändert', () => {
    expect(applyOfficialHazards(data, [])).toBe(data);
  });
});
