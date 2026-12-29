import { t } from '@lingui/core/macro';
import { percent, hourTime, clockTime } from '$lib/i18n/format';
import { useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '$lib/react/useStore';
import { overlayNowcastOnSnapshot } from '$lib/weather/applyRadarNowcast';
import { getFeelsLikeTemperature } from '$lib/weather/astronomy';
import { minuteClock } from '$lib/weather/clock';
import { buildConditions } from '$lib/weather/currentConditions';
import type { EverydayTip } from '$lib/weather/everydayTips';
import type { HourlyMiniTimelinePoint } from '$lib/weather/hourlyMiniTimeline';
import { formatPrecipAmount } from '$lib/weather/precipKind';
import { buildNextHoursOutlook, describeHour, type HourDetails } from '$lib/weather/simpleForecast';
import type { WeatherData } from '$lib/weather/types';
import {
  finiteOrNull,
  formatTime,
  formatWeekdayShort,
  getDateKeyInTimezone,
  getHourInTimezone,
  getWindDirection,
} from '$lib/weather/utils';
import { buildVirtualCurrent, getSelectedDayIndex, type ForecastSlotSelection } from '$lib/weather/virtualCurrent';
import { useStage, type WorldStage } from '$lib/weather/world/stage';
import { Icon } from '../../ui/Icon';
import { WeatherIcon } from '../WeatherIcon';
import { measureStage } from './measureStage';
import { TimeStrip } from './TimeStrip';
import css from './WeatherHero.module.css';

interface Props {
  weatherData: WeatherData;
  /** Daily values for high/low (with consensus mixed in) */
  dailyData: WeatherData;
  points: HourlyMiniTimelinePoint[];
  stage: WorldStage;
  selectedSlot: ForecastSlotSelection;
  onSlotSelect: (slot: ForecastSlotSelection) => void;
  /** Clothing tip to go with the sentence about the next hours */
  advice?: EverydayTip | null;
  /** Tap on sun or moon, leads to "Dein Tag" */
  onOrbSelect?: () => void;
}

/**
 * Header of the weather page. The temperature is in the landscape behind it (WeatherWorld),
 * here are the text on the lake and the hours along the waterline.
 */
export function WeatherHero({ weatherData, dailyData, points, stage, selectedSlot, onSlotSelect, advice = null, onOrbSelect }: Props) {
  const now = useStore(minuteClock);
  const tz = weatherData.location.timezone;
  const position = useStage(stage, (s) => Math.max(0, Math.min(points.length - 1, Math.round(s.position))));
  const point = points[position] as HourlyMiniTimelinePoint | undefined;
  const viewingNow = position === 0 || !point;
  const hourIndex = point?.index ?? -1;

  const snap = buildVirtualCurrent(weatherData, viewingNow ? null : { source: 'hourly', index: hourIndex });
  const current = overlayNowcastOnSnapshot(weatherData, snap, viewingNow ? now : snap.time);
  const conditions = buildConditions(weatherData, current, hourIndex);
  const { feelsLike } = getFeelsLikeTemperature(current.temperature, current.windSpeed, current.humidity);
  const dayIndex = getSelectedDayIndex(weatherData, hourIndex);
  const tempMax = finiteOrNull(dailyData.daily.temperatureMax?.[dayIndex]);
  const tempMin = finiteOrNull(dailyData.daily.temperatureMin?.[dayIndex]);
  const outlook = viewingNow ? buildNextHoursOutlook(weatherData, now) : null;
  const details = viewingNow ? null : describeHour(weatherData, hourIndex);

  const hourLabel = point ? labelOf(point.time, now, tz) : '';
  const valueText = `${viewingNow ? t`Jetzt` : hourLabel}, ${t`${Math.round(current.temperature)} Grad`}, ${conditions.description}`;
  const windText = details ? windTextOf(details) : '';

  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLElement>(null);
  const sky = useRef<HTMLDivElement>(null);
  /** Position of the header on the page: sun and moon arrive in page coordinates */
  const [origin, setOrigin] = useState({ x: 0, y: 0 });

  useLayoutEffect(
    () =>
      measureStage(root.current!, sky.current!, stage, (at) =>
        setOrigin((last) => (last.x === at.x && last.y === at.y ? last : at)),
      ),
    [stage],
  );

  const { length } = conditions.description;
  const titleClass = `${css['wh-title']} first-letter:uppercase ${length > (viewingNow ? 14 : 9) ? css['wh-long'] : ''} ${length > 17 ? css['wh-two'] : ''}`;

  return (
    <section className={`${css.wh} relative text-white`} aria-label={t`Wetter jetzt`} ref={root}>
      <div className={css['wh-sky']} ref={sky}>
        {/* Visually, the number is in the landscape */}
        <p className="sr-only" aria-live="off">
          {t`${Math.round(current.temperature)} Grad`}
        </p>
        {onOrbSelect && <Orb stage={stage} origin={origin} onSelect={onOrbSelect} />}
      </div>

      <div className={`${css['wh-text']} wx-stagger`}>
        <div className={css['wh-lines']}>
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <WeatherIcon icon={conditions.icon} surface="sky" eager className="h-14 w-14 shrink-0 drop-shadow lg:h-16 lg:w-16" />
              <div className={`${css['wh-head']} min-w-0 flex-1`}>
                <p className="flex items-center gap-2 text-sm font-semibold tabular-nums text-white">
                  {viewingNow ? (
                    <>
                      <span className={`${css['wh-live']} h-2 w-2 shrink-0 rounded-full bg-emerald-300`} aria-hidden="true" />
                      {t`Jetzt, ${clockTime(now, tz)}`}
                    </>
                  ) : (
                    <span className="truncate">{t`${hourLabel}, in ${position} Std.`}</span>
                  )}
                </p>
                <p className={titleClass}>{conditions.description}</p>
              </div>
              {!viewingNow && !playing && (
                <button type="button" className={css['wh-round']} onClick={() => onSlotSelect(null)} aria-label={t`Zurück zu jetzt`} title={t`Zurück zu jetzt`}>
                  <Icon name="arrow-counter-clockwise" className="h-5 w-5" />
                </button>
              )}
              <button
                type="button"
                className={`${css['wh-round']} ${css['wh-play']}`}
                onClick={() => setPlaying(!playing)}
                aria-label={playing ? t`Anhalten` : t`Tag abspielen`}
                title={playing ? t`Anhalten` : t`Tag abspielen`}
              >
                <Icon name={playing ? 'pause' : 'play'} className="h-5 w-5" />
                <span className="hidden md:inline">{playing ? t`Anhalten` : t`Tag abspielen`}</span>
              </button>
            </div>
            <p className="mt-2 flex flex-wrap gap-x-4 text-[0.9375rem] tabular-nums text-white/90">
              {tempMax !== null && <Degrees label={t`Hoch`} value={tempMax} />}
              {tempMin !== null && <Degrees label={t`Tief`} value={tempMin} />}
              <Degrees label={t`Gefühlt`} value={feelsLike} />
            </p>
          </div>

          <div className={css['wh-story']}>
            {outlook ? (
              <>
                <Icon name={outlook.icon} duotone className={`h-7 w-7 shrink-0 ${outlook.tone === 'wet' ? 'text-sky-200' : ''}`} />
                <div className="min-w-0">
                  <p className="font-semibold leading-snug">{outlook.text}</p>
                  {advice && <p className="text-sm leading-snug text-white/90">{advice.title}</p>}
                </div>
              </>
            ) : (
              details && (
                <>
                  <Icon name="wind" duotone className="h-7 w-7 shrink-0" />
                  <div className="min-w-0 tabular-nums">
                    <p className="font-semibold leading-snug">{rainTextOf(details)}</p>
                    <p className="text-sm leading-snug text-white/90">
                      {[windText, details.humidity !== null && t`${Math.round(details.humidity)} % Luftfeuchte`].filter(Boolean).join(', ')}
                    </p>
                  </div>
                </>
              )
            )}
          </div>
        </div>
      </div>

      <div className={css['wh-strip']}>
        <TimeStrip
          points={points}
          timeZone={tz}
          stage={stage}
          selectedSlot={selectedSlot}
          onSlotSelect={onSlotSelect}
          valueText={valueText}
          playing={playing}
          onPlayingChange={setPlaying}
        />
      </div>
    </section>
  );
}

/** Tap target on sun or moon, the landscape itself is only background */
function Orb({ stage, origin, onSelect }: { stage: WorldStage; origin: { x: number; y: number }; onSelect: () => void }) {
  const orb = useStage(stage, (s) => s.orb);
  if (!orb) return null;

  return (
    <button
      type="button"
      className={css['wh-orb']}
      style={{ left: `${orb.x - origin.x}px`, top: `${orb.y - origin.y}px` }}
      onClick={onSelect}
      aria-label={t`Sonnenstand und Tageslicht in „Dein Tag“ zeigen`}
      title={t`Dein Tag`}
    />
  );
}

function Degrees({ label, value }: { label: string; value: number }) {
  return (
    <span>
      {label} <strong className="font-semibold text-white">{`${Math.round(value)}°`}</strong>
    </span>
  );
}

function labelOf(time: Date, now: Date, tz: string): string {
  const hour = hourTime(getHourInTimezone(time, tz));
  const sameDay = getDateKeyInTimezone(time, tz) === getDateKeyInTimezone(now, tz);
  return sameDay ? hour : `${formatWeekdayShort(time, tz)} ${hour}`;
}

function windTextOf({ windSpeed, windGusts, windDirection }: HourDetails): string {
  if (windSpeed === null) return '';
  const gusty = windGusts !== null && windGusts >= windSpeed + 10;
  const wind = gusty ? t`Böen bis ${Math.round(windGusts)} km/h` : t`Wind ${Math.round(windSpeed)} km/h`;
  return windDirection === null ? wind : t`${wind} aus ${getWindDirection(windDirection)}`;
}

function rainTextOf(details: HourDetails): string {
  const amount = formatPrecipAmount(details.precipitation);
  const risk = details.precipProbability ?? 0;
  const falls = amount ?? t`Trocken`;
  return risk >= 10 ? t`${falls}, ${percent(Math.round(risk))} Risiko` : falls;
}
