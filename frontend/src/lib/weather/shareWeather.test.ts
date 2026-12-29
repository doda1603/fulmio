import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WeatherData } from './types';
import { buildShareText, canShareImage, canShareImages, shareImage, shareImages, shareText } from './shareWeather';
import { local as shareLocal, makeData as makeShareData, setHours as setShareHours } from './__tests__/shareTestData';

const now = new Date('2026-10-30T12:30:00Z');

function makeData(): WeatherData {
  return {
    location: { name: 'Hamburg', latitude: 53.5, longitude: 10, elevation: 5, timezone: 'Europe/Berlin', timezoneAbbreviation: 'CET' },
    hourly: {
      time: [new Date('2026-10-30T12:00:00Z'), new Date('2026-10-30T13:00:00Z')],
      temperature: new Float32Array([9.6, 10]),
    },
    daily: {
      time: [new Date('2026-10-30T00:00:00Z')],
      temperatureMax: new Float32Array([12.4]),
      temperatureMin: new Float32Array([4.6]),
      precipitationProbabilityMax: new Float32Array([70]),
    },
  } as unknown as WeatherData;
}

describe('buildShareText', () => {
  it('fasst Ort, Temperatur und Regen zusammen', () => {
    expect(buildShareText(makeData(), now)).toBe('Wetter in Hamburg: jetzt 10 °C, heute 5 bis 12 °C, Regenrisiko 70 %.');
  });

  it('nennt das Risiko nach der Art des Niederschlags von heute', () => {
    const snowy = makeShareData();
    snowy.daily.precipitationProbabilityMax![0] = 80;
    setShareHours(snowy, 0, 14, 20, { snow: 1, temp: -2 });
    expect(buildShareText(snowy, shareLocal(0, 10))).toContain('Risiko für Schnee 80 %');
    const mixed = makeShareData();
    mixed.daily.precipitationProbabilityMax![0] = 80;
    setShareHours(mixed, 0, 6, 12, { snow: 1, temp: -2 });
    setShareHours(mixed, 0, 12, 18, { rain: 1, temp: 4 });
    expect(buildShareText(mixed, shareLocal(0, 10))).toContain('Niederschlagsrisiko 80 %');
    mixed.daily.precipitationSum![0] = 6.4;
    expect(buildShareText(mixed, shareLocal(0, 10))).toContain('Niederschlagsrisiko 80 % (6,4 mm)');
  });

  it('kommt mit fehlenden Werten zurecht', () => {
    const data = makeData();
    data.hourly.temperature = null;
    (data.daily as { precipitationProbabilityMax: Float32Array | null }).precipitationProbabilityMax = null;
    expect(buildShareText(data, now)).toBe('Wetter in Hamburg: heute 5 bis 12 °C.');
  });
});

describe('shareText', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('kopiert, wenn es kein Teilen-Menü gibt', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await expect(shareText('Hallo')).resolves.toBe('copied');
    expect(writeText).toHaveBeenCalledWith('Hallo');
  });

  it('nimmt das Abbrechen im Menü nicht als Fehler', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('abgebrochen', 'AbortError'));
    vi.stubGlobal('navigator', { share });
    await expect(shareText('Hallo')).resolves.toBe('cancelled');
  });

  it('meldet einen Fehler, wenn beides scheitert', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('nein')) } });
    await expect(shareText('Hallo')).resolves.toBe('failed');
  });
});

describe('shareImage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const blob = new Blob(['x'], { type: 'image/jpeg' });

  it('gibt das Bild als Datei ins Teilen-Menü', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { canShare: () => true, share });
    expect(canShareImage(blob, 'wetter.jpg')).toBe(true);
    await expect(shareImage(blob, 'wetter.jpg')).resolves.toBe('shared');
    const file = share.mock.calls[0][0].files[0] as File;
    expect(file.name).toBe('wetter.jpg');
    expect(file.type).toBe('image/jpeg');
  });

  it('nimmt das Abbrechen im Menü nicht als Fehler', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('abgebrochen', 'AbortError'));
    vi.stubGlobal('navigator', { canShare: () => true, share });
    await expect(shareImage(blob, 'wetter.jpg')).resolves.toBe('cancelled');
  });

  it('lädt das Bild herunter, wo das Menü keine Dateien nimmt', async () => {
    vi.stubGlobal('navigator', {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const createObjectURL = vi.fn(() => 'blob:test');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    vi.useFakeTimers();
    expect(canShareImage(blob, 'wetter.jpg')).toBe(false);
    await expect(shareImage(blob, 'wetter.jpg')).resolves.toBe('downloaded');
    expect(click).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    vi.useRealTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });
});

describe('shareImages', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const files = [
    { blob: new Blob(['a'], { type: 'image/jpeg' }), fileName: 'wetter-1.jpg' },
    { blob: new Blob(['b'], { type: 'image/jpeg' }), fileName: 'wetter-2.jpg' },
  ];

  it('teilt mehrere Bilder in einem Rutsch', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { canShare: () => true, share });
    expect(canShareImages(files)).toBe(true);
    await expect(shareImages(files)).resolves.toBe('shared');
    expect(share).toHaveBeenCalledTimes(1);
    expect((share.mock.calls[0][0].files as File[]).map((f) => f.name)).toEqual(['wetter-1.jpg', 'wetter-2.jpg']);
  });

  it('lädt jedes Bild herunter, wo das Menü keine Dateien nimmt', async () => {
    vi.stubGlobal('navigator', {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
    await expect(shareImages(files)).resolves.toBe('downloaded');
    expect(click).toHaveBeenCalledTimes(2);
  });

  it('teilt nichts ohne Bilder', () => {
    vi.stubGlobal('navigator', { canShare: () => true });
    expect(canShareImages([])).toBe(false);
  });
});
