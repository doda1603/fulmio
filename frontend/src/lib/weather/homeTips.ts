import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { hourTime } from '../i18n/format';
import type { WeatherData } from './types';
import { hoursFrom, type EverydayTip, type Hour } from './everydayTips';
import { getDateKeyInTimezone, getHourInTimezone } from './utils';

// Tips around the house: airing always, frost, windshield and watering only when they
// have something to say right now.

const NEAR_HOURS = 12;
const DAY_HOURS = 24;
const GARDEN_HOURS = 36;

/** Indoor air that the outside is compared against: 21 °C at 50 % humidity. */
const INDOOR_ABSOLUTE_HUMIDITY = 9.2;
/** From here on there is noticeably more water in the air outside than inside. */
const MUGGY_ABSOLUTE_HUMIDITY = 11.5;
/** Above this an open window heats up the home. */
const TOO_WARM_C = 24;
const FREEZING_C = 0;
const ICE_C = 0.5;
const ICE_HUMIDITY = 80;
const RAIN_ENOUGH_MM = 3;
const GARDEN_WARM_C = 20;

/** Water content of the air in g/m³ (Magnus formula). */
export function absoluteHumidity(temperature: number, relativeHumidity: number): number {
  const vapor = (relativeHumidity / 100) * 6.112 * Math.exp((17.62 * temperature) / (243.12 + temperature));
  return (216.7 * vapor) / (273.15 + temperature);
}

const fmt = (value: number) => Math.round(value).toLocaleString(locale);

function dayWord(time: Date, now: Date, tz: string): string {
  return getDateKeyInTimezone(time, tz) === getDateKeyInTimezone(now, tz) ? t`Heute` : t`Morgen`;
}

function airTip(hours: Hour[], now: Date, tz: string): EverydayTip | null {
  const base = { id: 'air' as const, icon: 'wind' as const, title: t`Lüften` };
  const current = hours[0];
  if (current?.temperature == null) return null;

  if (current.temperature >= TOO_WARM_C) {
    const cooler = hours.find((h) => h.temperature !== null && h.temperature < TOO_WARM_C - 2);
    return {
      ...base,
      status: 'bad',
      statusLabel: t`Später`,
      detail: cooler ? t`Erst ab ${hourTime(getHourInTimezone(cooler.time, tz))}, draußen ist es zu warm` : t`Draußen ist es zu warm`,
    };
  }
  const outside = current.humidity === null ? null : absoluteHumidity(current.temperature, current.humidity);
  if (outside !== null && outside >= MUGGY_ABSOLUTE_HUMIDITY) {
    return { ...base, status: 'bad', statusLabel: t`Lieber nicht`, detail: t`Draußen ist die Luft feuchter als drinnen` };
  }
  if (current.temperature <= FREEZING_C) {
    return { ...base, status: 'ok', statusLabel: t`Kurz`, detail: t`Fünf Minuten Stoßlüften reichen` };
  }
  const drier = outside !== null && outside < INDOOR_ABSOLUTE_HUMIDITY;
  return {
    ...base,
    status: drier ? 'good' : 'ok',
    statusLabel: drier ? t({ message: 'Gut', context: 'a good time' }) : t`Geht`,
    detail: drier ? t`Draußen trockenere Luft, Feuchte zieht ab` : t`Stoßlüften bringt frische Luft`,
  };
}

/** Sensitive plants are only still outside in spring and autumn. */
function isFrostSeason(now: Date, tz: string): boolean {
  const month = Number(getDateKeyInTimezone(now, tz).slice(5, 7));
  return (month >= 3 && month <= 5) || (month >= 9 && month <= 11);
}

function frostTip(hours: Hour[], now: Date, tz: string): EverydayTip | null {
  if (!isFrostSeason(now, tz)) return null;
  const coldest = hours.reduce<Hour | null>(
    (low, h) => (h.temperature !== null && (low === null || h.temperature < (low.temperature as number)) ? h : low),
    null,
  );
  if (coldest?.temperature == null || coldest.temperature > FREEZING_C) return null;
  return {
    id: 'frost',
    icon: 'plant',
    title: t`Pflanzen`,
    status: 'bad',
    statusLabel: t`Frost`,
    detail: t`Bis ${fmt(coldest.temperature)} °C: Empfindliches reinholen`,
  };
}

function scrapeTip(hours: Hour[], now: Date, tz: string): EverydayTip | null {
  const icy = hours.find((h) => {
    const hour = getHourInTimezone(h.time, tz);
    return hour >= 5 && hour <= 9 && h.temperature !== null && h.temperature <= ICE_C && (h.humidity ?? 0) >= ICE_HUMIDITY;
  });
  if (!icy) return null;
  return {
    id: 'scrape',
    icon: 'snowflake',
    title: t`Autoscheibe`,
    status: 'ok',
    statusLabel: t`Kratzen`,
    detail: t`${dayWord(icy.time, now, tz)} früh vereist möglich, fünf Minuten einplanen`,
  };
}

function gardenTip(hours: Hour[], now: Date, tz: string): EverydayTip | null {
  const month = Number(getDateKeyInTimezone(now, tz).slice(5, 7));
  if (month < 4 || month > 9) return null;
  const base = { id: 'garden' as const, icon: 'potted-plant' as const, title: t`Gießen` };
  const rain = hours.reduce((sum, h) => sum + h.precipitation, 0);
  if (rain >= RAIN_ENOUGH_MM) {
    return { ...base, status: 'good', statusLabel: t`Nicht nötig`, detail: t`Rund ${fmt(rain)} mm Regen kommen` };
  }
  const warmest = Math.max(...hours.map((h) => h.temperature ?? -Infinity));
  if (warmest < GARDEN_WARM_C) return null;
  return { ...base, status: 'info', statusLabel: t({ message: 'Abends', context: 'when to water' }), detail: t`Kein nennenswerter Regen in Sicht` };
}

/** Up to four tips for the house, matching weather and season. */
export function buildHomeTips(weatherData: WeatherData, now: Date): EverydayTip[] {
  const tz = weatherData.location.timezone;
  const near = hoursFrom(weatherData, now, NEAR_HOURS);
  if (near.length === 0) return [];
  const day = hoursFrom(weatherData, now, DAY_HOURS);
  return [
    airTip(near, now, tz),
    frostTip(day, now, tz),
    scrapeTip(day, now, tz),
    gardenTip(hoursFrom(weatherData, now, GARDEN_HOURS), now, tz),
  ].filter((tip): tip is EverydayTip => tip !== null);
}
