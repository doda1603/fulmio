import { t } from '@lingui/core/macro';
import { consensusFetchOptionsFromStore } from '../consensusWeightsService';
import { WeatherService, type ConsensusData } from '../weatherService';
import { buildShareCard } from './shareCard';
import { renderShareCard, SHARE_CARD_SIZE } from './shareCardCanvas';
import { buildShareDay, defaultShareDay, shareDayChoices, type ShareDayChoice } from './shareDay';
import { renderShareDay } from './shareDayCanvas';
import { buildShareForecast, buildShareForecastText, type ShareForecastRange } from './shareForecast';
import { renderShareForecast } from './shareForecastCanvas';
import type { WeatherData } from './types';

// Draws the weather images for the share sheet, without an interface: a session lasts from
// opening to closing and applies to the weather data of that moment. Fresh data in the
// background leaves the preview as it is.

export type ShareMode = 'now' | 'forecast' | 'day';

/** What is to be drawn; `key` names everything the image depends on */
export interface ShareWish {
  key: string;
  mode: ShareMode;
  range: ShareForecastRange;
  parts: boolean;
  dayKey: string | null;
}

export interface ShareImage {
  blob: Blob;
  url: string;
  width: number;
  height: number;
  fileName: string;
}

/** Finished images with text; drawn once per selection per opening */
export interface SharePreview {
  images: ShareImage[];
  alt: string;
  text: string | null;
}

export interface ShareDays {
  choices: ShareDayChoice[];
  /** Preselected as long as nobody has chosen a day */
  standard: string | null;
}

export interface ShareSessionEvents {
  /** Consensus there or failed, so the days to choose from are settled too */
  onConsensus: (state: 'ok' | 'failed', days: ShareDays) => void;
  /** This is how many days the forecast image really has */
  onDayCount: (key: string, count: number) => void;
  onPreview: (key: string, preview: SharePreview) => void;
  onFailed: (key: string) => void;
}

export interface ShareSession {
  /** Draws a selection, each only once */
  draw: (wish: ShareWish) => void;
  /** After that nothing reports back anymore, and the image URLs are released */
  stop: () => void;
}

/** The image for now waits this long for the consensus, then the model's values apply */
export const NOW_CONSENSUS_WAIT_MS = 2500;
/** Forecast and day wait longer, they should come from the consensus */
export const CONSENSUS_WAIT_MS = 30_000;

const within = <T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

interface Source {
  data: WeatherData;
  now: Date;
  /** Consensus without the time limit of the image for now, null if it fails */
  consensus: Promise<ConsensusData | null>;
  /** Hourly values from the consensus */
  hourly: Promise<WeatherData | null>;
  /** Aborts on closing whatever has not been drawn yet */
  signal: AbortSignal;
}

interface Drawing {
  images: Omit<ShareImage, 'url'>[];
  alt: string;
  text: string | null;
}

async function drawNow({ data, now, consensus, hourly, signal }: Source): Promise<Drawing> {
  const [day, hours] = await Promise.all([
    within(consensus, NOW_CONSENSUS_WAIT_MS, null),
    within(hourly, NOW_CONSENSUS_WAIT_MS, null),
  ]);
  signal.throwIfAborted();
  const card = buildShareCard(data, day, now, hours);
  const blob = await renderShareCard(card);
  return { images: [{ blob, ...SHARE_CARD_SIZE, fileName: card.fileName }], alt: card.alt, text: null };
}

async function drawForecast(source: Source, wish: ShareWish, onDayCount: (count: number) => void): Promise<Drawing> {
  const [consensus, consensusHourly] = await Promise.all([source.consensus, source.hourly]);
  source.signal.throwIfAborted();
  const forecast = buildShareForecast(source.data, consensus, wish.range, source.now, { parts: wish.parts, consensusHourly });
  onDayCount(forecast.days.length);
  const text = buildShareForecastText(forecast);
  const images = await renderShareForecast(forecast);
  return {
    images: images.map((image, i) => ({ ...image, fileName: forecast.pages[i].fileName })),
    alt: forecast.pages.map((page) => page.alt).join(' '),
    text,
  };
}

async function drawDay(source: Source, wish: ShareWish): Promise<Drawing> {
  const [consensus, hourly] = await Promise.all([source.consensus, source.hourly]);
  source.signal.throwIfAborted();
  const day = wish.dayKey ? buildShareDay(source.data, consensus, wish.dayKey, source.now, hourly) : null;
  if (!day) throw new Error(t`Für den Tag gibt es keine Daten`);
  return { images: [{ ...(await renderShareDay(day)), fileName: day.fileName }], alt: day.alt, text: day.text };
}

export function startShareSession(data: WeatherData, events: ShareSessionEvents): ShareSession {
  const { latitude, longitude } = data.location;
  // Like the weather page: already in the cache there, with the user's own weights
  const consensus = within(
    WeatherService.fetchConsensusData(latitude, longitude, consensusFetchOptionsFromStore({ days: 14 })).catch(() => null),
    CONSENSUS_WAIT_MS,
    null,
  );
  const hourly = consensus.then((c) => (c ? WeatherService.fetchConsensusHourly(data, c, 14).catch(() => null) : null));
  const closing = new AbortController();
  const { signal } = closing;
  const source: Source = { data, now: new Date(), consensus, hourly, signal };

  const urls: string[] = [];
  const started = new Set<string>();

  void Promise.all([consensus, hourly]).then(([c, h]) => {
    if (signal.aborted) return;
    const choices = shareDayChoices(data, c, source.now, h);
    events.onConsensus(c ? 'ok' : 'failed', { choices, standard: defaultShareDay(choices, data, source.now) });
  });

  async function render(wish: ShareWish) {
    try {
      const drawing = await (wish.mode === 'now'
        ? drawNow(source)
        : wish.mode === 'forecast'
          ? drawForecast(source, wish, (count) => events.onDayCount(wish.key, count))
          : drawDay(source, wish));
      if (signal.aborted) return;
      const images = drawing.images.map((image) => {
        const url = URL.createObjectURL(image.blob);
        urls.push(url);
        return { ...image, url };
      });
      events.onPreview(wish.key, { ...drawing, images });
    } catch (err) {
      if (signal.aborted) return;
      console.warn('Wetterbild nicht erzeugt:', err);
      events.onFailed(wish.key);
    }
  }

  return {
    draw(wish) {
      if (signal.aborted || started.has(wish.key) || (wish.mode === 'day' && !wish.dayKey)) return;
      started.add(wish.key);
      void render(wish);
    },
    stop() {
      closing.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    },
  };
}
