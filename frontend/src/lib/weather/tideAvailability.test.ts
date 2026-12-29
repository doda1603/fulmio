import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readTideMemo, resolveTideAvailability, writeTideMemo } from './tideAvailability';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 14);

describe('Gezeiten-Merker', () => {
  it('merkt je Ort, ob es Daten gibt', () => {
    const storage = memoryStorage();
    expect(readTideMemo(53.87, 8.7, NOW, storage)).toBeNull();

    writeTideMemo(53.87, 8.7, true, NOW, storage);
    writeTideMemo(51.51, 7.47, false, NOW, storage);
    expect(readTideMemo(53.87, 8.7, NOW, storage)).toBe(true);
    expect(readTideMemo(51.51, 7.47, NOW, storage)).toBe(false);
    // the same 0.1° cell counts as the same place
    expect(readTideMemo(51.52, 7.46, NOW, storage)).toBe(false);
    expect(readTideMemo(51.9, 7.47, NOW, storage)).toBeNull();
  });

  it('vergisst Einträge nach 30 Tagen', () => {
    const storage = memoryStorage();
    writeTideMemo(51.51, 7.47, false, NOW, storage);
    expect(readTideMemo(51.51, 7.47, NOW + 29 * DAY, storage)).toBe(false);
    expect(readTideMemo(51.51, 7.47, NOW + 31 * DAY, storage)).toBeNull();
  });

  it('behält nur die jüngsten 40 Orte', () => {
    const storage = memoryStorage();
    for (let i = 0; i < 45; i++) writeTideMemo(40 + i, 5, false, NOW + i, storage);
    expect(readTideMemo(40, 5, NOW + 50, storage)).toBeNull();
    expect(readTideMemo(84, 5, NOW + 50, storage)).toBe(false);
    const stored = JSON.parse(storage.data.get('wx-tide-availability') ?? '{}');
    expect(Object.keys(stored)).toHaveLength(40);
  });

  it('kommt mit kaputtem oder fehlendem Speicher zurecht', () => {
    const broken = memoryStorage({ 'wx-tide-availability': '{nicht json' });
    expect(readTideMemo(51.51, 7.47, NOW, broken)).toBeNull();
    writeTideMemo(51.51, 7.47, true, NOW, broken);
    expect(readTideMemo(51.51, 7.47, NOW, broken)).toBe(true);

    expect(readTideMemo(51.51, 7.47, NOW, null)).toBeNull();
    expect(() => writeTideMemo(51.51, 7.47, true, NOW, null)).not.toThrow();
  });
});

describe('resolveTideAvailability', () => {
  const noSeaLevel = { hourly: { time: [1, 2, 3], sea_level_height_msl: [null, null, null] } };

  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('fragt außerhalb der Küstengebiete gar nicht erst', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    // Munich
    expect(await resolveTideAvailability(48.14, 11.58)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('merkt sich einen Binnenort im Küstenrechteck und fragt nicht erneut', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(noSeaLevel)));
    vi.stubGlobal('fetch', fetchMock);
    // Dortmund lies in the "Nordseeküste" rectangle but has no sea level
    expect(await resolveTideAvailability(51.51, 7.47)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await resolveTideAvailability(51.51, 7.47)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('merkt sich einen Ausfall nicht', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await resolveTideAvailability(51.51, 7.47)).toBeNull();
    expect(await resolveTideAvailability(51.51, 7.47)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
