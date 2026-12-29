import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WeatherData } from './types';

// Drawing happens on a canvas, which jsdom does not have, and the consensus comes from the network.
// This is only about the flow, so both stand still until the test lets them continue.
const h = vi.hoisted(() => ({
  consensus: Promise.resolve(null) as Promise<unknown>,
  renderShareCard: vi.fn(async () => new Blob(['karte'])),
  renderShareDay: vi.fn(async () => ({ blob: new Blob(['tag']), width: 1, height: 1 })),
  renderShareForecast: vi.fn(async () => [{ blob: new Blob(['woche']), width: 1, height: 1 }]),
  buildShareCard: vi.fn((..._: unknown[]) => ({ fileName: 'jetzt.jpg', alt: 'Jetzt' })),
  buildShareDay: vi.fn((..._: unknown[]) => ({ fileName: 'tag.jpg', alt: 'Tag', text: 'Tagestext' }) as unknown),
}));

vi.mock('../consensusWeightsService', () => ({ consensusFetchOptionsFromStore: (extra: object) => extra }));
vi.mock('../weatherService', () => ({
  WeatherService: { fetchConsensusData: () => h.consensus, fetchConsensusHourly: async () => ({ hourly: {} }) },
}));
vi.mock('./shareCard', () => ({ buildShareCard: h.buildShareCard }));
vi.mock('./shareCardCanvas', () => ({ renderShareCard: h.renderShareCard, SHARE_CARD_SIZE: { width: 1080, height: 1350 } }));
vi.mock('./shareDay', () => ({
  buildShareDay: h.buildShareDay,
  defaultShareDay: (choices: { key: string }[]) => choices[0]?.key ?? null,
  shareDayChoices: () => [{ key: '2026-12-26', label: 'Heute', dateLabel: '26.12.' }],
}));
vi.mock('./shareDayCanvas', () => ({ renderShareDay: h.renderShareDay }));
vi.mock('./shareForecast', () => ({
  buildShareForecast: () => ({ days: [1, 2, 3, 4, 5], pages: [{ fileName: 'woche.jpg', alt: 'Woche' }] }),
  buildShareForecastText: () => 'Wochentext',
}));
vi.mock('./shareForecastCanvas', () => ({ renderShareForecast: h.renderShareForecast }));

import { CONSENSUS_WAIT_MS, NOW_CONSENSUS_WAIT_MS, startShareSession, type ShareWish } from './shareSession';

const data = { location: { latitude: 48, longitude: 8 } } as WeatherData;
const wish = (change: Partial<ShareWish>): ShareWish => ({ key: 'now', mode: 'now', range: 7, parts: true, dayKey: null, ...change });
const never = new Promise<unknown>(() => {});

function start() {
  const events = { onConsensus: vi.fn(), onDayCount: vi.fn(), onPreview: vi.fn(), onFailed: vi.fn() };
  return { session: startShareSession(data, events), events };
}

describe('startShareSession', () => {
  let revoked: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    h.consensus = Promise.resolve({ days: [] });
    revoked = [];
    let count = 0;
    URL.createObjectURL = () => `blob:${++count}`;
    URL.revokeObjectURL = (url) => void revoked.push(url);
  });
  afterEach(() => void vi.useRealTimers());

  it('zeichnet jede Auswahl nur einmal', async () => {
    const { session, events } = start();
    session.draw(wish({}));
    session.draw(wish({}));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.renderShareCard).toHaveBeenCalledOnce();
    expect(events.onPreview).toHaveBeenCalledWith('now', expect.objectContaining({ alt: 'Jetzt', text: null }));
  });

  it('nimmt für das Jetzt-Bild nach kurzem Warten das Modell', async () => {
    h.consensus = never;
    const { session, events } = start();
    session.draw(wish({}));
    await vi.advanceTimersByTimeAsync(NOW_CONSENSUS_WAIT_MS - 1);
    expect(events.onPreview).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.buildShareCard.mock.calls[0][1]).toBeNull();
    expect(events.onPreview).toHaveBeenCalledOnce();
  });

  it('wartet für die Vorhersage länger und meldet dann, dass der Konsens fehlt', async () => {
    h.consensus = never;
    const { session, events } = start();
    session.draw(wish({ key: 'forecast-7', mode: 'forecast' }));
    await vi.advanceTimersByTimeAsync(CONSENSUS_WAIT_MS - 1);
    expect(events.onPreview).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(events.onConsensus).toHaveBeenCalledWith('failed', expect.anything());
    expect(events.onDayCount).toHaveBeenCalledWith('forecast-7', 5);
    expect(events.onPreview).toHaveBeenCalledWith('forecast-7', expect.objectContaining({ text: 'Wochentext' }));
  });

  it('zeichnet einen Tag erst, wenn einer gewählt ist', async () => {
    const { session, events } = start();
    session.draw(wish({ key: 'day-', mode: 'day' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.renderShareDay).not.toHaveBeenCalled();
    const days = events.onConsensus.mock.calls[0][1];
    session.draw(wish({ key: `day-${days.standard}`, mode: 'day', dayKey: days.standard }));
    await vi.advanceTimersByTimeAsync(0);
    expect(events.onPreview).toHaveBeenCalledWith('day-2026-12-26', expect.objectContaining({ text: 'Tagestext' }));
  });

  it('meldet einen Tag ohne Daten als gescheitert', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.buildShareDay.mockReturnValueOnce(null);
    const { session, events } = start();
    session.draw(wish({ key: 'day-x', mode: 'day', dayKey: 'x' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(events.onFailed).toHaveBeenCalledWith('day-x');
  });

  it('gibt beim Schließen die Adressen frei und meldet danach nichts mehr', async () => {
    const { session, events } = start();
    session.draw(wish({}));
    await vi.advanceTimersByTimeAsync(0);
    let finish!: (blob: Blob) => void;
    h.renderShareCard.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    session.draw(wish({ key: 'now-2' }));
    await vi.advanceTimersByTimeAsync(0);
    session.stop();
    finish(new Blob());
    await vi.advanceTimersByTimeAsync(0);
    expect(revoked).toEqual(['blob:1']);
    expect(events.onPreview).toHaveBeenCalledOnce();
    expect(events.onFailed).not.toHaveBeenCalled();
  });
});
