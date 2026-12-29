import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { IconName } from '$lib/icons/glyphs';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { useLatest } from '$lib/react/useLatest';
import { useStore } from '$lib/react/useStore';
import { resolvedDark } from '$lib/stores/theme';
import { toast } from '$lib/ui/toast';
import { motionSentence, type PrecipMotion } from '$lib/weather/precipMotion';
import { createRadarMap, type RadarLayer } from '$lib/weather/radarMap';
import { RADAR_CLASSES, radarClassColor, type NowcastMapFrame } from '$lib/weather/radarNowcast';
import { shareImage } from '$lib/weather/shareWeather';
import { useDarkSurface } from '$lib/weather/surface';
import type { NowcastStep } from '$lib/weather/types';
import { Icon } from '../ui/Icon';
import { IconBadge } from '../ui/IconBadge';
import './nowcastRadarMap.css';
import { badgeTone, cardSubtitleClass, cardTitleClass } from './ui';

interface Props {
  lat: number;
  lon: number;
  /** Radar precipitation at the location, for the course above the time slider. */
  steps?: NowcastStep[];
  /** Direction of movement (thunderstorm cell or upper wind) for the line below the title and the cloud drift */
  motion?: PrecipMotion | null;
}

/** Legend labels at the class boundaries. */
const LEGEND_TICKS = [0.1, 1, 5, 15, 45, 150].map((v) => ({
  pct: (RADAR_CLASSES.findIndex((c) => c.from === v) / RADAR_CLASSES.length) * 100,
  label: v.toLocaleString(locale),
}));

const frameMs = (frame: NowcastMapFrame | undefined): number => (frame?.time ? new Date(frame.time).getTime() : NaN);

function clock(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

/** Minutes since the first frame */
function minutesAhead(frames: NowcastMapFrame[], index: number): number | null {
  const first = frameMs(frames[0]);
  const now = frameMs(frames[index]);
  if (!Number.isFinite(first) || !Number.isFinite(now)) return null;
  return Math.round((now - first) / 60000);
}

/** Time marks below the slider (every 30 minutes). */
function timeTicks(frames: NowcastMapFrame[]): { pct: number; label: string }[] {
  const first = frameMs(frames[0]);
  const last = frameMs(frames[frames.length - 1]);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first) return [];
  const span = last - first;
  const out: { pct: number; label: string }[] = [];
  for (let m = 0; m * 60000 <= span + 1; m += 30) {
    out.push({ pct: ((m * 60000) / span) * 100, label: m === 0 ? t`Jetzt` : `+${m}` });
  }
  return out;
}

/** Precipitation at the location per radar frame (from the point data). */
function rainPerFrame(frames: NowcastMapFrame[], steps: NowcastStep[]): number[] {
  if (!frames.length || !steps.length) return [];
  const byTime = steps.map((s) => ({ t: new Date(s.time).getTime(), rate: s.rateMmH })).filter((s) => Number.isFinite(s.t));
  return frames.map((f) => {
    const t = new Date(f.time).getTime();
    let best: { t: number; rate: number } | null = null;
    for (const s of byTime) {
      if (Math.abs(s.t - t) <= 150_000 && (!best || Math.abs(s.t - t) < Math.abs(best.t - t))) best = s;
    }
    return best?.rate ?? 0;
  });
}

function barHeight(rate: number): number {
  if (rate < 0.1) return 0;
  // logarithmic: 0.1 mm/h ≈ 15 %, 30 mm/h = full
  const h = 15 + (Math.log10(rate / 0.1) / Math.log10(300)) * 85;
  return Math.min(100, Math.max(15, h));
}

export function NowcastRadarMap({ lat, lon, steps = [], motion = null }: Props) {
  // The weather page is always dark, whatever theme the app has
  const darkPage = useDarkSurface();
  const darkTheme = useStore(resolvedDark);
  const dark = darkPage || darkTheme;

  const still = useReducedMotion();
  const [radar] = useState(() => createRadarMap(!still));
  const { frames, frameIndex, playing, failed, mapReady, layers, clouds, warningAreas, stormCells, hint, dry, note } = useSyncExternalStore(
    radar.subscribe,
    radar.getView,
  );
  const canvas = useRef<HTMLDivElement>(null);
  const latestMotion = useLatest(motion);

  // Before the map is built: it starts in the right colours
  useEffect(() => radar.setDark(dark), [radar, dark]);

  // The map belongs to the place it was opened at, whoever shows it gives every place its own (`key`)
  const buildMap = useEffectEvent((container: HTMLElement) => radar.mount(container, { lat, lon, wind: () => latestMotion.current }));
  useEffect(() => (canvas.current ? buildMap(canvas.current) : undefined), []);

  const cloudsAvailable = !!clouds?.available && !!clouds.pngBase64 && clouds.coordinates?.length === 4;
  const offsetMin = minutesAhead(frames, frameIndex);
  const offsetLabel = offsetMin == null ? '' : offsetMin <= 0 ? t`Jetzt` : `+${offsetMin} min`;
  const timeLabel = clock(frames[frameIndex]?.time);
  const cloudTimeLabel = clock(clouds?.time);
  const localRain = rainPerFrame(frames, steps);
  const hasLocalRain = localRain.some((r) => r >= 0.1);

  async function shareRadar() {
    const blob = await radar.capture();
    if (!blob) {
      toast.error(t`Radarbild konnte nicht erzeugt werden`);
      return;
    }
    await shareImage(blob, 'regenradar.png');
  }

  function layerChip(layer: RadarLayer, icon: IconName, label: string) {
    return (
      <button
        type="button"
        className={`nowcast-chip ${layers[layer] ? 'nowcast-chip-on' : ''}`}
        aria-pressed={layers[layer]}
        onClick={() => radar.toggleLayer(layer)}
      >
        <Icon name={icon} className="h-4 w-4" />
        {label}
      </button>
    );
  }

  return (
    <section className="wx-card overflow-hidden">
      <div className="px-4 sm:px-5 pt-4 sm:pt-5 pb-3 flex items-start justify-between gap-3">
        <IconBadge name="broadcast" className={badgeTone.blue} />
        <div className="min-w-0 flex-1">
          <h3 className={cardTitleClass}>{t`Niederschlagsradar`}</h3>
          <p className={cardSubtitleClass}>{cloudsAvailable ? t`Nächste 2 Stunden · DWD-Radar · Satellit` : t`Nächste 2 Stunden · DWD-Radar`}</p>
          {/* Where nothing falls, nothing drifts either */}
          {motion && !dry && (
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-gray-700 dark:text-gray-200">
              {/* navigation-arrow points northwest on its own, hence +45° */}
              <span
                className="inline-flex shrink-0 text-sky-600 transition-transform duration-500 dark:text-sky-400"
                style={{ transform: `rotate(${motion.headingDeg + 45}deg)` }}
                aria-hidden="true"
              >
                <Icon name="navigation-arrow" duotone className="h-4 w-4" />
              </span>
              <span>
                {motionSentence(motion)} · {motion.speedKmh} km/h
              </span>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                ({motion.source === 'cell' ? t`Gewitterzelle` : t`Höhenwind`})
              </span>
            </p>
          )}
        </div>
        {timeLabel && (
          <div
            className={`shrink-0 flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold tabular-nums ${
              offsetMin === 0
                ? 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200'
                : 'bg-gray-100 text-gray-800 dark:bg-zinc-800 dark:text-gray-100'
            }`}
            aria-live="off"
          >
            {offsetMin === 0 && <span className="nowcast-live-dot" aria-hidden="true" />}
            <span>{t`${timeLabel} Uhr`}</span>
          </div>
        )}
      </div>

      <div className={`relative nowcast-radar-stage ${dark ? 'nowcast-radar-stage-dark' : ''}`}>
        <div ref={canvas} className="nowcast-radar-canvas" />

        {mapReady && !failed && (
          <>
            <div className="absolute top-2.5 left-2.5 right-12 z-[2] flex flex-wrap gap-1.5" role="group" aria-label={t`Kartenebenen`}>
              {layerChip('rain', 'drop', t`Regen`)}
              {cloudsAvailable && layerChip('clouds', 'cloud', t`Wolken`)}
              {!!warningAreas?.features.length && layerChip('warnings', 'warning', t`Warnungen`)}
              {!!stormCells?.features.length && layerChip('cells', 'cloud-lightning', t`Gewitter`)}
              <button type="button" className="nowcast-chip" aria-label={t`Radarbild teilen`} onClick={shareRadar}>
                <Icon name="export" className="h-4 w-4" />
                {t`Teilen`}
              </button>
            </div>

            {note && (
              <button
                type="button"
                className="absolute inset-x-2.5 bottom-10 z-[2] rounded-xl bg-white/95 px-3 py-2 text-left text-xs font-medium text-gray-800 shadow dark:bg-zinc-900/90 dark:text-gray-100"
                aria-label={t`Hinweis schließen`}
                onClick={radar.closeNote}
              >
                {note}
              </button>
            )}

            {/* Otherwise a dry situation looks like an animation that is not running */}
            {hint && !note && layers.rain && (
              <div className="pointer-events-none absolute inset-x-2.5 bottom-14 z-[2] flex justify-center">
                <p className="max-w-64 rounded-2xl bg-white/95 px-3.5 py-2 text-center text-xs font-medium text-balance text-gray-800 shadow-sm sm:max-w-none sm:text-sm dark:bg-zinc-900/90 dark:text-gray-100">
                  {hint}
                </p>
              </div>
            )}

            {offsetLabel && (
              <div className="absolute bottom-2.5 left-2.5 z-[2] rounded-full bg-white/90 dark:bg-zinc-900/85 backdrop-blur px-2.5 py-1 text-xs font-semibold tabular-nums text-gray-800 dark:text-gray-100 shadow-sm pointer-events-none">
                {offsetLabel}
              </div>
            )}
          </>
        )}

        {!mapReady && !failed && (
          <div className="absolute inset-0 animate-pulse bg-slate-300/30 dark:bg-zinc-700/30 pointer-events-none" />
        )}
        {failed && (
          <div className="absolute inset-0 z-[2] flex items-center justify-center px-4 text-center text-sm font-medium text-gray-700 dark:text-gray-100 pointer-events-none">
            <span className="rounded-full bg-white/90 px-3.5 py-2 shadow dark:bg-zinc-900/90">
              {t`Radar für diesen Standort nicht verfügbar`}
            </span>
          </div>
        )}
      </div>

      {frames.length > 0 && !failed && (
        <div className="px-4 sm:px-5 pt-3 pb-4 sm:pb-5 space-y-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="h-11 w-11 shrink-0 rounded-full bg-sky-700 text-white shadow-sm hover:bg-sky-800 active:scale-95 transition flex items-center justify-center"
              onClick={radar.togglePlaying}
              aria-label={playing ? t`Animation anhalten` : t`Animation abspielen`}
              title={playing ? t`Anhalten` : t`Abspielen`}
            >
              {playing ? <Icon name="pause" duotone className="h-5 w-5" /> : <Icon name="play" duotone className="h-5 w-5 ml-0.5" />}
            </button>

            <div className="flex-1 min-w-0">
              {hasLocalRain && (
                // Precipitation at your location per frame
                <div className="nowcast-rain-strip" aria-hidden="true">
                  {localRain.map((rate, i) => (
                    <span
                      key={i}
                      className={`nowcast-rain-bar ${i === frameIndex ? 'nowcast-rain-bar-active' : ''}`}
                      style={{ height: `${barHeight(rate)}%`, background: radarClassColor(rate) ?? 'transparent' }}
                    />
                  ))}
                </div>
              )}
              <input
                type="range"
                className="nowcast-radar-range w-full"
                min="0"
                max={Math.max(0, frames.length - 1)}
                value={frameIndex}
                style={{ '--progress': `${frames.length > 1 ? (frameIndex / (frames.length - 1)) * 100 : 0}%` } as CSSProperties}
                onChange={(e) => radar.seek(Number(e.currentTarget.value) || 0)}
                aria-label={t`Radarzeit`}
                aria-valuetext={timeLabel ? t`${timeLabel} Uhr, ${offsetLabel}` : undefined}
              />
              <div
                className="relative h-4 mx-[11px] text-xs font-medium tabular-nums text-gray-500 dark:text-gray-400"
                aria-hidden="true"
              >
                {timeTicks(frames).map((t) => (
                  <span key={t.pct} className="absolute -translate-x-1/2" style={{ left: `${t.pct}%` }}>
                    {t.label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Legend below the map, so the map stays clear on the phone */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs text-gray-600 dark:text-gray-300">
              <span className="font-semibold">
                {t`Niederschlag`} <span className="font-normal text-gray-500 dark:text-gray-400">mm/h</span>
              </span>
              {cloudsAvailable && layers.clouds && (
                <span className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400">
                  <span className="nowcast-cloud-swatch" aria-hidden="true" />
                  {cloudTimeLabel ? t`Wolken · Satellit ${cloudTimeLabel} Uhr` : t`Wolken`}
                </span>
              )}
            </div>
            <div className="flex h-2.5 rounded-full overflow-hidden" aria-hidden="true">
              {RADAR_CLASSES.map((c) => (
                <span key={c.from} className="flex-1" style={{ background: c.color }} />
              ))}
            </div>
            <div className="relative h-4 text-xs tabular-nums text-gray-500 dark:text-gray-400" aria-hidden="true">
              {LEGEND_TICKS.map((t) => (
                <span key={t.pct} className="absolute" style={{ left: `${t.pct}%` }}>
                  {t.label}
                </span>
              ))}
            </div>
            <p className="sr-only">
              {t`Farbskala des DWD von 0,1 mm/h (hellblau) über grün, gelb und rot bis über 150 mm/h (blau).`}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
