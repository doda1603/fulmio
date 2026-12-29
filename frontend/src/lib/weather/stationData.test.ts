import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calibrationForDay,
  correctTemperatures,
  correctionNote,
  fetchStationObservation,
  modelScoreRows,
  stationReadings,
  stationTimeLabel,
  watchCalibration,
  type CalibrationPayload,
} from './stationData';

const calibration: CalibrationPayload = {
  available: true,
  segments: [
    { from: 1, to: 2, bias_max: 0.4, bias_min: -0.6 },
    { from: 3, to: 5, bias_max: 0, bias_min: 0.3 },
  ],
  scores: [
    { model: 'auto', temp_mae: 1.2, rain_mae: 1.1 },
    { model: 'ecmwf', temp_mae: 0.9, rain_mae: 1.4 },
  ],
};

describe('calibrationForDay', () => {
  it('finds the segment of a forecast day', () => {
    expect(calibrationForDay(calibration, 1)?.bias_max).toBe(0.4);
    expect(calibrationForDay(calibration, 4)?.bias_min).toBe(0.3);
    expect(calibrationForDay(calibration, 9)).toBeNull();
    expect(calibrationForDay(null, 1)).toBeNull();
  });
});

describe('correctTemperatures', () => {
  it('subtracts the bias', () => {
    const segment = { from: 1, to: 2, bias_max: 0.5, bias_min: -1 };
    expect(correctTemperatures(10, 4, segment)).toEqual({ tempMax: 9.5, tempMin: 5 });
  });

  it('leaves the values alone without a correction', () => {
    expect(correctTemperatures(10, 4, null)).toEqual({ tempMax: 10, tempMin: 4 });
  });

  it('never lets the low rise above the high', () => {
    const segment = { from: 1, to: 2, bias_max: 1.5, bias_min: -1.5 };
    const { tempMax, tempMin } = correctTemperatures(7, 6, segment);
    expect(tempMax).toBeGreaterThanOrEqual(tempMin);
  });
});

describe('stationReadings', () => {
  it('shows gusts only when they stand out and rain only when it fell', () => {
    expect(
      stationReadings({ available: true, temperature: 9.6, wind_speed: 10.4, wind_gust: 15.8, precipitation_60: 0 }),
    ).toEqual(['9,6 °C', 'Wind 10 km/h']);
    expect(
      stationReadings({ available: true, temperature: -1, wind_speed: 20, wind_gust: 42, precipitation_60: 1.25 }),
    ).toEqual(['-1,0 °C', 'Wind 20, Böen 42 km/h', '1,3 mm in 1 h']);
  });
});

describe('stationTimeLabel', () => {
  it('formats in the zone of the place', () => {
    expect(stationTimeLabel({ available: true, observed_at: '2026-10-30T19:30:00Z' }, 'Europe/Berlin')).toBe('20:30');
    expect(stationTimeLabel({ available: true }, 'Europe/Berlin')).toBeNull();
  });
});

describe('modelScoreRows', () => {
  it('marks the best model per value', () => {
    const rows = modelScoreRows(calibration);
    expect(rows.map((r) => r.label)).toEqual(['Auto', 'ECMWF']);
    expect(rows[1].bestTemp).toBe(true);
    expect(rows[0].bestRain).toBe(true);
    expect(rows[0].temp).toBe('±1,2 °C');
  });

  it('stays empty without scores', () => {
    expect(modelScoreRows(null)).toEqual([]);
  });
});

describe('correctionNote', () => {
  it('names the direction of the error', () => {
    const note = correctionNote(calibration);
    expect(note).toContain('Höchstwerte 0,4 °C zu warm');
    expect(note).toContain('Tiefstwerte 0,6 °C zu kühl');
  });

  it('is silent when nothing is corrected', () => {
    expect(correctionNote({ available: true, segments: [{ from: 1, to: 2, bias_max: 0, bias_min: 0 }] })).toBeNull();
    expect(correctionNote(null)).toBeNull();
  });
});

describe('watchCalibration', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Responds with the bodies in order, after that always with the last one. */
  const stubFetch = (bodies: unknown[]) => {
    const fetchMock = vi.fn(async (_url: string) => {
      const body = bodies[Math.min(fetchMock.mock.calls.length - 1, bodies.length - 1)];
      return { ok: true, json: async () => body } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('asks again while the fit is still pending', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch([{ available: false, pending: true }, { available: true, days: 45 }]);
    const seen: (CalibrationPayload | null)[] = [];
    watchCalibration(10.01, 20.01, (result) => seen.push(result));

    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([null]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(seen[1]).toMatchObject({ available: true, days: 45 });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after the retries', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch([{ available: false, pending: true }]);
    const seen: unknown[] = [];
    watchCalibration(10.02, 20.02, (result) => seen.push(result), 1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([null, null]);
  });

  it('asks only once where there is no station', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch([{ available: false, message: 'Keine Station in der Nähe' }]);
    const seen: unknown[] = [];
    watchCalibration(10.04, 20.04, (result) => seen.push(result), 4);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([null]);

    // The response is remembered: a second observer does not ask again
    watchCalibration(10.04, 20.04, (result) => seen.push(result));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([null, null]);
  });

  it('tries again after a failed request', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string) => {
      if (fetchMock.mock.calls.length === 1) throw new Error('offline');
      return { ok: true, json: async () => ({ available: true, days: 30 }) } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);
    const seen: (CalibrationPayload | null)[] = [];
    watchCalibration(10.05, 20.05, (result) => seen.push(result));

    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(seen[1]).toMatchObject({ days: 30 });
  });

  it('stops when cancelled', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch([{ available: false, pending: true }]);
    const seen: unknown[] = [];
    const stop = watchCalibration(10.03, 20.03, (result) => seen.push(result));

    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([null]);
  });
});

describe('fetchStationObservation', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const stub = (bodies: unknown[]) => {
    const fetchMock = vi.fn(async (_url: string) => {
      const body = bodies[Math.min(fetchMock.mock.calls.length - 1, bodies.length - 1)];
      if (body instanceof Error) throw body;
      return { ok: true, json: async () => body } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('remembers the reading for five minutes', async () => {
    vi.useFakeTimers();
    const fetchMock = stub([{ available: true, temperature: 8.4 }, { available: true, temperature: 9.1 }]);

    expect((await fetchStationObservation(30.01, 40.01))?.temperature).toBe(8.4);
    expect((await fetchStationObservation(30.01, 40.01))?.temperature).toBe(8.4);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1);
    expect((await fetchStationObservation(30.01, 40.01))?.temperature).toBe(9.1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares one request between simultaneous callers', async () => {
    const fetchMock = stub([{ available: true, temperature: 3 }]);
    const [a, b] = await Promise.all([fetchStationObservation(30.02, 40.02), fetchStationObservation(30.02, 40.02)]);
    expect(a?.temperature).toBe(3);
    expect(b?.temperature).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('remembers that there is no station nearby', async () => {
    const fetchMock = stub([{ available: false, message: 'Keine Station in der Nähe' }]);
    expect(await fetchStationObservation(30.03, 40.03)).toBeNull();
    expect(await fetchStationObservation(30.03, 40.03)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks again after a failed request', async () => {
    const fetchMock = stub([new Error('offline'), { available: true, temperature: 5 }]);
    expect(await fetchStationObservation(30.04, 40.04)).toBeNull();
    expect((await fetchStationObservation(30.04, 40.04))?.temperature).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives nothing to a caller that has moved on', async () => {
    stub([{ available: true, temperature: 5 }]);
    const ctrl = new AbortController();
    const pending = fetchStationObservation(30.05, 40.05, ctrl.signal);
    ctrl.abort();
    expect(await pending).toBeNull();
    // The request itself kept running and is there for the next caller
    expect((await fetchStationObservation(30.05, 40.05))?.temperature).toBe(5);
  });
});
