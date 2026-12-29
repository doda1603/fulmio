import { plural, t } from '@lingui/core/macro';
import { RADAR_NOUNS } from './precipKind';
import { capitalize, percent } from '../i18n/format';
import type { ThunderstormCell, WeatherData, WeatherHazard, WeatherHazardLevel } from './types';
import { formatTime, buildTodayTimePhraseFromSegments } from './utils';
import { formatPrecipInsightIcon } from './applyRadarNowcast';
import { SEVERE_GUST_KMH, STORM_GUST_KMH } from './icons';
import { RAIN_HEAVY_MMH, RAIN_MODERATE_MMH, rateFrom15min } from './precipIntensity';

const INDOORS = t`Geh in ein Gebäude und meide offene Flächen.`;

const sentences = (...parts: (string | null)[]) => parts.filter(Boolean).join(' ');

export function detectHazards(data: WeatherData): WeatherHazard[] {
  const hazards: WeatherHazard[] = [];
  const current = data.current;
  const timestamp = current.time?.getTime?.() ?? Date.now();

  // Wind hazards
  const gust = typeof current.windGusts === 'number' ? current.windGusts : 0;
  if (gust >= 118) {
    hazards.push({
      id: `wind-orkan-${timestamp}`,
      level: 'warning',
      title: t`Orkanböen aktuell`,
      description: t`Extrem starke Böen bis ${gust} km/h. Aufenthalt im Freien vermeiden!`,
      icon: 'tornado',
    });
  } else if (gust >= SEVERE_GUST_KMH) {
    hazards.push({
      id: `wind-sturm-${timestamp}`,
      level: 'warning',
      title: t`Schwere Sturmböen aktuell`,
      description: t`Böen bis ${gust} km/h. Lose Gegenstände sichern und vorsichtig unterwegs sein.`,
      icon: 'wind',
    });
  } else if (gust >= STORM_GUST_KMH) {
    hazards.push({
      id: `wind-boeen-${timestamp}`,
      level: 'watch',
      title: t`Sturmböen aktuell`,
      description: t`Böen bis ${gust} km/h. Vorsicht bei Aktivitäten im Freien.`,
      icon: 'wind',
    });
  }

  const totalRain = (current.rain ?? 0) + (current.showers ?? 0);
  const totalSnow = current.snowfall ?? 0;
  const precipitation = current.precipitation ?? Math.max(totalRain, totalSnow);

  // Thunderstorm detection
  const thunderDetails = detectThunderstorm(data, current, timestamp);
  if (thunderDetails) {
    const probabilityText = typeof thunderDetails.probability === 'number'
      ? t`Wahrscheinlichkeit: ${percent(Math.round(thunderDetails.probability))}.`
      : null;
    hazards.push({
      id: `thunderstorm-${timestamp}`,
      level: thunderDetails.level,
      title: thunderDetails.title,
      description: sentences(t`Gewittergefahr laut Vorhersage.`, probabilityText, INDOORS),
      icon: 'cloud-lightning',
    });
  }

  // Lightning potential from minutely15
  detectLightningPotential(data, timestamp, hazards);
  
  // Pressure-based thunderstorm fallback
  detectPressureBasedThunder(data, current, timestamp, hazards);

  // Ice and snow hazards
  detectIceHazards(data, current, timestamp, hazards);

  // Snow hazards
  if (totalSnow >= 1.5 || (precipitation >= 2.5 && totalSnow >= 1)) {
    hazards.push({
      id: `snow-heavy-${timestamp}`,
      level: 'warning',
      title: t`Heftiger Schneefall aktuell`,
      description: t`Schnell wachsende Schneedecke und schlechte Sicht. Fahrten verschieben.`,
      icon: 'snowflake',
    });
  } else if (totalSnow >= 0.5) {
    hazards.push({
      id: `snow-moderate-${timestamp}`,
      level: 'watch',
      title: t`Schneefall aktuell`,
      description: t`Anhaltender Schneefall. Fahr vorsichtig und plane mehr Zeit ein.`,
      icon: 'cloud-snow',
    });
  }

  // Rain hazards (DWD intensity in mm/h). After the radar overlay (nowcastSteps set)
  // current.rain/showers/precipitation are already mm/h; without radar they come from
  // Open-Meteo `current` (interval 900 s) and are totals over the previous 15 min.
  // Only rain+showers: precipitation contains snow as water equivalent.
  const currentIsRate = (data.nowcastSteps?.length ?? 0) > 0;
  const rainRate = currentIsRate ? totalRain : rateFrom15min(totalRain);
  if (rainRate >= RAIN_HEAVY_MMH) {
    hazards.push({
      id: `rain-heavy-${timestamp}`,
      level: 'warning',
      title: t`Starker Regen aktuell`,
      description: t`Starkregen kann Überflutungen verursachen. Keller und Tiefgaragen schützen.`,
      icon: 'cloud-rain',
    });
  } else if (rainRate >= RAIN_MODERATE_MMH) {
    hazards.push({
      id: `rain-moderate-${timestamp}`,
      level: 'watch',
      title: t`Kräftiger Regen aktuell`,
      description: t`Kräftiger Regen. Auf rutschige Straßen und volle Gullys achten.`,
      icon: 'cloud-rain',
    });
  }

  detectNowcastRainHazard(data, timestamp, hazards);

  // Temperature hazards
  const temp = current.temperature;
  if (typeof temp === 'number') {
    if (temp >= 30) {
      hazards.push({
        id: `heat-${timestamp}`,
        level: 'watch',
        title: t`Starke Hitze aktuell`,
        description: t`Hohe Temperaturen. Viel trinken und direkte Sonne meiden.`,
        icon: 'thermometer-hot',
      });
    } else if (temp <= -10) {
      hazards.push({
        id: `freeze-${timestamp}`,
        level: 'watch',
        title: t`Strenger Frost aktuell`,
        description: t`Sehr niedrige Temperaturen. Auf Glätte und Frostschäden achten.`,
        icon: 'thermometer-cold',
      });
    }
  }

  // Today forecasts
  detectTodayIceHazard(data, timestamp, hazards);
  detectTodayWindHazard(data, timestamp, hazards);
  detectTodayThunderHazard(data, timestamp, hazards);
  detectTodayRainHazard(data, timestamp, hazards);
  detectTodaySnowHazard(data, timestamp, hazards);
  detectTodayTemperatureHazards(data, timestamp, hazards);

  // Filter redundant hazards
  return filterRedundantHazards(data, hazards);
}

const KONRAD_ETA_MAX_MIN = 45;
const KONRAD_CLOSE_KM = 15;

/**
 * Hazards from DWD KONRAD3D thunderstorm cell tracking (radar-measured,
 * not model-based). Returns at most one hazard for the most relevant cell.
 */
export function konradCellHazards(cells: ThunderstormCell[] | undefined | null, timestamp: number = Date.now()): WeatherHazard[] {
  if (!Array.isArray(cells) || cells.length === 0) return [];

  const overhead = cells.find((c) => c.overhead);
  if (overhead) {
    return [{
      id: `konrad-cell-${overhead.id}-${timestamp}`,
      level: 'warning',
      title: t`Gewitterzelle über dir`,
      description: sentences(t`DWD-Radar verfolgt eine konvektive Zelle direkt über deinem Standort.`, konradFlagsText(overhead), INDOORS),
      icon: 'cloud-lightning',
      source: t`DWD Radar`,
    }];
  }

  const approaching = cells.find(
    (c) => c.approaching && (c.etaMinutes ?? 99) <= KONRAD_ETA_MAX_MIN && c.closestApproachKm <= KONRAD_CLOSE_KM,
  );
  if (!approaching) return [];

  const eta = approaching.etaMinutes ?? 0;
  const severe = approaching.hail || approaching.mesocyclone;
  return [{
    id: `konrad-cell-${approaching.id}-${timestamp}`,
    level: severe ? 'warning' : 'watch',
    title: t`Gewitterzelle in ~${eta} Minuten`,
    description: sentences(
      t`DWD-Radar verfolgt eine konvektive Zelle in ${Math.round(approaching.distanceKm)} km Entfernung — sie erreicht deinen Standort in ca. ${eta} Minuten.`,
      konradFlagsText(approaching),
      t`Geh rechtzeitig in ein Gebäude.`,
    ),
    icon: 'cloud-lightning',
    source: t`DWD Radar`,
  }];
}

function konradFlagsText(cell: ThunderstormCell): string | null {
  const parts: string[] = [];
  if (cell.hail) parts.push(t`Hagelgefahr`);
  if (cell.heavyRain) {
    parts.push(cell.heavyRainMm > 0 ? t`Starkregen möglich (bis ${Math.round(cell.heavyRainMm)} mm/h)` : t`Starkregen möglich`);
  }
  if (cell.gust) {
    parts.push(cell.maxGustKmh > 0 ? t`schwere Böen möglich (bis ${Math.round(cell.maxGustKmh)} km/h)` : t`schwere Böen möglich`);
  }
  if (cell.lightningRate > 0) parts.push(t`aktive Blitzentladung`);
  if (cell.mesocyclone) parts.push(t`Rotation (Mesozyklon)`);
  return parts.length ? capitalize(`${parts.join(', ')}.`) : null;
}

function detectThunderstorm(
  data: WeatherData,
  current: WeatherData['current'],
  timestamp: number
): { level: WeatherHazardLevel; title: string; probability: number | null } | null {
  const thunderCodes = new Set([95, 96, 99]);
  const currentCode = current.weatherCode ?? null;

  const hourlyTimes = data.hourly?.time ?? [];
  let nearestIdx = -1;
  if (hourlyTimes.length > 0 && current.time instanceof Date && !Number.isNaN(current.time.getTime())) {
    const target = current.time.getTime();
    let minDiff = Number.POSITIVE_INFINITY;
    for (let i = 0; i < hourlyTimes.length; i++) {
      const diff = Math.abs(hourlyTimes[i].getTime() - target);
      if (diff < minDiff) {
        minDiff = diff;
        nearestIdx = i;
      }
    }
  }

  const valueAt = (arr: Float32Array | null, idx: number): number | null => {
    if (!arr || idx < 0 || idx >= arr.length) return null;
    return arr[idx];
  };

  const thunderProb = valueAt(data.hourly?.thunderstormProbability ?? null, nearestIdx);
  const hourlyWeatherCode = valueAt(data.hourly?.weatherCode ?? null, nearestIdx);
  const effectiveCode = typeof currentCode === 'number' ? currentCode : hourlyWeatherCode ?? null;

  if (effectiveCode !== null && thunderCodes.has(Math.round(effectiveCode))) {
    return {
      level: Math.round(effectiveCode) >= 96 ? 'warning' : 'watch',
      title: Math.round(effectiveCode) >= 96 ? t`Schweres Gewitter aktuell` : t`Gewitter aktuell`,
      probability: thunderProb ?? null,
    };
  }

  if (thunderProb !== null && thunderProb >= 55) {
    return {
      level: thunderProb >= 75 ? 'warning' : 'watch',
      title: thunderProb >= 75 ? t`Gewitterwarnung aktuell` : t`Gewitter aktuell möglich`,
      probability: thunderProb,
    };
  }

  const totalRain = (current.rain ?? 0) + (current.showers ?? 0);
  if (totalRain >= 6 && (thunderProb ?? 0) >= 35 && (current.cloudCover ?? 0) >= 70) {
    return {
      level: 'watch',
      title: t`Heftige Schauer mit Gewittertendenz aktuell`,
      probability: thunderProb ?? null,
    };
  }

  return null;
}

function detectLightningPotential(data: WeatherData, timestamp: number, hazards: WeatherHazard[]): void {
  const min15 = data.minutely15;
  if (!min15 || !Array.isArray(min15.time) || !(min15.lightningPotential instanceof Float32Array)) return;

  const times = min15.time;
  let nearestIdx = -1;
  let minDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < times.length; i++) {
    const diff = Math.abs(times[i].getTime() - timestamp);
    if (diff < minDiff) { minDiff = diff; nearestIdx = i; }
  }
  
  if (nearestIdx < 0) return;

  const windowMinutes = 60;
  const stepMinutes = 15;
  const steps = Math.max(1, Math.floor(windowMinutes / stepMinutes));
  const start = Math.max(0, nearestIdx - steps);
  const end = Math.min(times.length - 1, nearestIdx + steps);
  
  let maxLpScaled = 0;
  let maxIdx = nearestIdx;
  for (let i = start; i <= end; i++) {
    const lpRaw = min15.lightningPotential[i];
    const lpScaled = lpRaw > 1 ? Math.min(1, lpRaw / 100) : Math.max(0, lpRaw);
    if (lpScaled > maxLpScaled) {
      maxLpScaled = lpScaled;
      maxIdx = i;
    }
  }
  
  if (maxLpScaled >= 0.6) {
    const when = times[maxIdx];
    hazards.push({
      id: `lightning-window-${timestamp}`,
      level: maxLpScaled >= 0.8 ? 'warning' : 'watch',
      title: maxLpScaled >= 0.8 ? t`Gewitter in der Nähe aktuell` : t`Mögliche Gewitter in der Nähe aktuell`,
      description: t`Erhöhtes Blitzrisiko (±60min). Maximale Aktivität um ${formatTime(when, data.location.timezone)}. Geh in ein Gebäude und meide offene Flächen.`,
      icon: 'cloud-lightning',
    });
  }
}

function detectPressureBasedThunder(
  data: WeatherData,
  current: WeatherData['current'],
  timestamp: number,
  hazards: WeatherHazard[]
): void {
  try {
    const hourlyTimes = data.hourly?.time ?? [];
    let nearestIdx = -1;
    if (hourlyTimes.length > 0 && current.time instanceof Date && !Number.isNaN(current.time.getTime())) {
      const target = current.time.getTime();
      let minDiff = Number.POSITIVE_INFINITY;
      for (let i = 0; i < hourlyTimes.length; i++) {
        const diff = Math.abs(hourlyTimes[i].getTime() - target);
        if (diff < minDiff) { minDiff = diff; nearestIdx = i; }
      }
    }
    
    const spArr = data.hourly?.surfacePressure;
    const valAt = (arr: Float32Array | null | undefined, idx: number): number | null => {
      if (!arr || idx < 0 || idx >= arr.length) return null;
      return arr[idx];
    };
    
    const spNow = valAt(spArr, nearestIdx);
    const spPrev3h = valAt(spArr, nearestIdx - 3);
    const pressureLow = typeof spNow === 'number' && spNow <= 1005;
    const pressureDrop = (typeof spNow === 'number' && typeof spPrev3h === 'number') ? (spNow - spPrev3h) <= -2 : false;

    const hintsStrong = (
      ((current.rain ?? 0) + (current.showers ?? 0) >= 1.2 || (current.precipitation ?? 0) >= 1.2) &&
      (current.cloudCover ?? 0) >= 85 &&
      (current.windGusts ?? 0) >= 25
    );

    if (hintsStrong && (pressureLow || pressureDrop)) {
      const warn = ((current.rain ?? 0) + (current.showers ?? 0) >= 3) || (current.windGusts ?? 0) >= 50;
      hazards.push({
        id: `thunder-fallback-pressure-${timestamp}`,
        level: warn ? 'warning' : 'watch',
        title: warn ? t`Gewitter in der Nähe` : t`Mögliche Gewitter in der Nähe`,
        description: pressureDrop
          ? t`Konvektive Lage mit Druckabfall (≤ −2 hPa/3h) und auffälligen Niederschlag/Wind-Indikatoren.`
          : t`Konvektive Lage mit niedrigem Luftdruck (≤ 1005 hPa) und auffälligen Niederschlag/Wind-Indikatoren.`,
        icon: 'cloud-lightning',
      });
    }
  } catch { /* ignore */ }
}

function detectIceHazards(
  data: WeatherData,
  current: WeatherData['current'],
  timestamp: number,
  hazards: WeatherHazard[]
): void {
  const tempNow = typeof current.temperature === 'number' ? current.temperature : null;
  const rainNow = (current.rain ?? 0) + (current.showers ?? 0);
  const snowNow = current.snowfall ?? 0;
  const precipNow = current.precipitation ?? Math.max(rainNow, snowNow);
  const humidityNow = typeof current.humidity === 'number' ? current.humidity : null;

  if (tempNow === null) return;

  if (tempNow <= 0.5 && rainNow >= 0.1) {
    hazards.push({
      id: `ice-freezing-rain-${timestamp}`,
      level: 'warning',
      title: t`Glatteisgefahr aktuell`,
      description: t`Bei Temperaturen um 0°C fällt Regen. Straßen und Wege können sehr glatt werden.`,
      icon: 'snowflake',
    });
  } else if (tempNow <= 1.5 && snowNow >= 0.1) {
    hazards.push({
      id: `ice-snow-${timestamp}`,
      level: 'watch',
      title: t`Schneeglätte aktuell`,
      description: t`Schnee auf kaltem Untergrund kann für glatte Straßen und Wege sorgen. Sei vorsichtig unterwegs.`,
      icon: 'snowflake',
    });
  } else if (tempNow <= 0 && humidityNow !== null && humidityNow >= 95 && precipNow < 0.1) {
    hazards.push({
      id: `ice-rime-${timestamp}`,
      level: 'watch',
      title: t`Mögliche Reifglätte aktuell`,
      description: t`Kalte und sehr feuchte Luft kann für überfrierende Nässe und Reifglätte sorgen, vor allem in den Morgenstunden.`,
      icon: 'snowflake',
    });
  } else if (tempNow <= 0.5) {
    detectFreezingWetHazard(data, current, timestamp, hazards);
  }
}

function detectFreezingWetHazard(
  data: WeatherData,
  current: WeatherData['current'],
  timestamp: number,
  hazards: WeatherHazard[]
): void {
  try {
    const hourlyTimes = data.hourly?.time ?? [];
    let nearestIdx = -1;
    if (hourlyTimes.length > 0 && current.time instanceof Date && !Number.isNaN(current.time.getTime())) {
      const target = current.time.getTime();
      let minDiff = Number.POSITIVE_INFINITY;
      for (let i = 0; i < hourlyTimes.length; i++) {
        const diff = Math.abs(hourlyTimes[i].getTime() - target);
        if (diff < minDiff) {
          minDiff = diff;
          nearestIdx = i;
        }
      }
    }
    if (nearestIdx >= 0 && data.hourly?.precipitation) {
      let wetHours = 0;
      for (let i = Math.max(0, nearestIdx - 3); i <= nearestIdx; i++) {
        const p = data.hourly.precipitation[i] ?? 0;
        if (typeof p === 'number' && p >= 0.2) {
          wetHours++;
        }
      }
      if (wetHours >= 2) {
        hazards.push({
          id: `ice-freezing-wet-${timestamp}`,
          level: 'watch',
          title: t`Überfrierende Nässe aktuell möglich`,
          description: t`In den letzten Stunden gab es Niederschlag bei Temperaturen um 0°C. Nasse Straßen und Wege können überfrieren.`,
          icon: 'snowflake',
        });
      }
    }
  } catch { /* ignore */ }
}

function getHourSegment(hour: number): string | null {
  if (!Number.isFinite(hour)) return null;
  if (hour < 5) return 'nachts';
  if (hour < 11) return 'morgens';
  if (hour < 14) return 'mittags';
  if (hour < 18) return 'nachmittags';
  if (hour < 22) return 'abends';
  return 'nachts';
}

function detectTodayIceHazard(data: WeatherData, timestamp: number, hazards: WeatherHazard[]): void {
  try {
    const daily = data.daily;
    const tMinArr = daily.temperatureMin;
    const precipSumArr = daily.precipitationSum;
    const snowSumArr = daily.snowfallSum;
    
    if (!tMinArr || tMinArr.length === 0) return;
    
    const tMin0 = tMinArr[0];
    const precipDay = precipSumArr && precipSumArr.length > 0 ? precipSumArr[0] : 0;
    const snowDay = snowSumArr && snowSumArr.length > 0 ? snowSumArr[0] : 0;
    const tempMinToday = typeof tMin0 === 'number' ? tMin0 : NaN;
    
    if (!Number.isFinite(tempMinToday) || tempMinToday > 0.5 || (precipDay < 1 && snowDay < 0.5)) return;

    const tz = data.location?.timezone || 'UTC';
    const day0 = daily.time?.[0];
    const hourlyTimes = data.hourly?.time ?? [];
    const tempArr = data.hourly?.temperature ?? null;
    const precipArr = data.hourly?.precipitation ?? null;
    const snowArr = data.hourly?.snowfall ?? null;

    let timePhrase = '';
    if (day0 instanceof Date && hourlyTimes.length > 0 && tempArr && precipArr) {
      const dayKey = day0.toLocaleDateString('de-DE', { timeZone: tz });
      const segments = new Set<string>();
      let hadWetCold = false;

      for (let i = 0; i < hourlyTimes.length; i++) {
        const t = hourlyTimes[i];
        if (!(t instanceof Date)) continue;
        const localDate = t.toLocaleDateString('de-DE', { timeZone: tz });
        if (localDate !== dayKey) continue;

        const tempH = tempArr[i];
        const precipH = precipArr[i] ?? 0;
        const snowH = snowArr ? snowArr[i] ?? 0 : 0;
        if (typeof tempH !== 'number' || Number.isNaN(tempH)) continue;

        const wetColdNow = tempH <= 0.5 && (precipH >= 0.2 || snowH >= 0.1);
        const residualIce = !wetColdNow && hadWetCold && tempH <= 0;

        if (wetColdNow || residualIce) {
          const hourStr = t.toLocaleTimeString('de-DE', { timeZone: tz, hour: '2-digit', hour12: false });
          const hour = Number(hourStr.slice(0, 2));
          const seg = getHourSegment(hour);
          if (seg) segments.add(seg);
        }

        if (wetColdNow) hadWetCold = true;
      }

      timePhrase = buildTodayTimePhraseFromSegments(segments);
    }

    const baseText = t`Heute liegen die Temperaturen um oder unter 0°C bei Niederschlag. Es besteht verbreitet Glättegefahr auf Straßen und Wegen.`;
    const description = timePhrase ? sentences(t`Glättegefahr ${timePhrase}.`, baseText) : baseText;
    hazards.push({
      id: `ice-today-${timestamp}`,
      level: 'watch',
      title: t`Glättegefahr heute`,
      description,
      icon: 'snowflake',
    });
  } catch { /* ignore */ }
}

function detectTodayWindHazard(data: WeatherData, timestamp: number, hazards: WeatherHazard[]): void {
  try {
    const tz = data.location?.timezone || 'UTC';
    const daily = data.daily;
    const day0 = daily.time?.[0];
    const hourlyTimes = data.hourly?.time ?? [];
    const gustArr = data.hourly?.windGusts ?? null;
    
    if (!(day0 instanceof Date) || hourlyTimes.length === 0 || !gustArr) return;

    const dayKey = day0.toLocaleDateString('de-DE', { timeZone: tz });
    const segments = new Set<string>();
    let maxGust = 0;
    
    for (let i = 0; i < hourlyTimes.length; i++) {
      const t = hourlyTimes[i];
      if (!(t instanceof Date)) continue;
      const localDate = t.toLocaleDateString('de-DE', { timeZone: tz });
      if (localDate !== dayKey) continue;
      const g = gustArr[i];
      if (typeof g !== 'number' || Number.isNaN(g) || g < 60) continue;
      
      const hourStr = t.toLocaleTimeString('de-DE', { timeZone: tz, hour: '2-digit', hour12: false });
      const hour = Number(hourStr.slice(0, 2));
      const seg = getHourSegment(hour);
      if (seg) segments.add(seg);
      if (g > maxGust) maxGust = g;
    }
    
    const phrase = buildTodayTimePhraseFromSegments(segments);
    if (phrase && maxGust > 0) {
      const level: WeatherHazardLevel = maxGust >= SEVERE_GUST_KMH ? 'warning' : 'watch';
      const title =
        maxGust >= SEVERE_GUST_KMH
          ? t`Schwere Sturmböen heute`
          : maxGust >= STORM_GUST_KMH
            ? t`Sturmböen heute`
            : t`Starker Wind heute`;
      hazards.push({
        id: `wind-today-${timestamp}`,
        level,
        title,
        description: t`Erhöhte Wind- und Böengefahr ${phrase}. Böen bis ${Math.round(maxGust)} km/h möglich. Lose Gegenstände sichern und vorsichtig unterwegs sein.`,
        icon: 'wind',
      });
    }
  } catch { /* ignore */ }
}

function detectTodayThunderHazard(data: WeatherData, timestamp: number, hazards: WeatherHazard[]): void {
  try {
    const tz = data.location?.timezone || 'UTC';
    const daily = data.daily;
    const day0 = daily.time?.[0];
    const hourlyTimes = data.hourly?.time ?? [];
    const tpArr = data.hourly?.thunderstormProbability ?? null;
    
    if (!(day0 instanceof Date) || hourlyTimes.length === 0 || !tpArr) return;

    const dayKey = day0.toLocaleDateString('de-DE', { timeZone: tz });
    const segments = new Set<string>();
    let maxProb = 0;
    
    for (let i = 0; i < hourlyTimes.length; i++) {
      const t = hourlyTimes[i];
      if (!(t instanceof Date)) continue;
      const localDate = t.toLocaleDateString('de-DE', { timeZone: tz });
      if (localDate !== dayKey) continue;
      const p = tpArr[i];
      if (typeof p !== 'number' || Number.isNaN(p) || p < 45) continue;
      
      const hourStr = t.toLocaleTimeString('de-DE', { timeZone: tz, hour: '2-digit', hour12: false });
      const hour = Number(hourStr.slice(0, 2));
      const seg = getHourSegment(hour);
      if (seg) segments.add(seg);
      if (p > maxProb) maxProb = p;
    }
    
    const phrase = buildTodayTimePhraseFromSegments(segments);
    if (phrase && maxProb > 0) {
      const level: WeatherHazardLevel = maxProb >= 75 ? 'warning' : 'watch';
      hazards.push({
        id: `thunder-today-${timestamp}`,
        level,
        title: t`Gewittergefahr heute`,
        description: t`Gewittergefahr ${phrase}. Bleib dann besser im Gebäude.`,
        icon: 'cloud-lightning',
      });
    }
  } catch { /* ignore */ }
}

function detectTodayRainHazard(data: WeatherData, timestamp: number, hazards: WeatherHazard[]): void {
  try {
    const tz = data.location?.timezone || 'UTC';
    const daily = data.daily;
    const day0 = daily.time?.[0];
    const hourlyTimes = data.hourly?.time ?? [];
    const precipArr = data.hourly?.precipitation ?? null;
    
    if (!(day0 instanceof Date) || hourlyTimes.length === 0 || !precipArr) return;

    const dayKey = day0.toLocaleDateString('de-DE', { timeZone: tz });
    const segments = new Set<string>();
    let maxPrec = 0;
    let run = 0;
    let longestRun = 0;
    
    for (let i = 0; i < hourlyTimes.length; i++) {
      const t = hourlyTimes[i];
      if (!(t instanceof Date)) continue;
      const localDate = t.toLocaleDateString('de-DE', { timeZone: tz });
      if (localDate !== dayKey) continue;
      // hourly.precipitation: total of the previous hour = mm/h.
      const p = precipArr[i] ?? 0;
      if (typeof p !== 'number' || Number.isNaN(p) || p < RAIN_MODERATE_MMH) {
        run = 0;
        continue;
      }
      run++;
      if (run > longestRun) longestRun = run;
      
      const hourStr = t.toLocaleTimeString('de-DE', { timeZone: tz, hour: '2-digit', hour12: false });
      const hour = Number(hourStr.slice(0, 2));
      const seg = getHourSegment(hour);
      if (seg) segments.add(seg);
      if (p > maxPrec) maxPrec = p;
    }
    
    const phrase = buildTodayTimePhraseFromSegments(segments);
    if (phrase && maxPrec > 0) {
      const heavy = maxPrec >= RAIN_HEAVY_MMH;
      // "Dauer" only if the heavy rain lasts long: ≥ 3 times of day or ≥ 6 hours in a row.
      const longLasting = segments.size >= 3 || longestRun >= 6;
      const level: WeatherHazardLevel = heavy ? 'warning' : 'watch';
      const title = heavy ? t`Starker Regen heute` : longLasting ? t`Dauerregen heute` : t`Kräftiger Regen heute`;
      const description = heavy
        ? t`Starkregen ${phrase}. Starkregen kann Überflutungen verursachen. Keller und Tiefgaragen schützen.`
        : longLasting
          ? t`Anhaltender Regen ${phrase}. Auf rutschige Straßen und volle Gullys achten.`
          : t`Kräftiger Regen ${phrase}. Auf rutschige Straßen und volle Gullys achten.`;
      hazards.push({
        id: `rain-today-${timestamp}`,
        level,
        title,
        description,
        icon: 'cloud-rain',
      });
    }
  } catch { /* ignore */ }
}

function detectNowcastRainHazard(data: WeatherData, timestamp: number, hazards: WeatherHazard[]): void {
  const insight = data.precipInsight;
  if (!insight || insight.kind !== 'rain_in' || insight.minutes == null) return;
  if (insight.minutes < 1 || insight.minutes > 45) return;

  const now = Date.now();
  const until = now + insight.minutes * 60_000 + 5 * 60_000;
  // NowcastStep.rateMmH is radar intensity in mm/h.
  const heavy = (data.nowcastSteps ?? []).some(
    (s) => s.rateMmH >= RAIN_HEAVY_MMH && s.time.getTime() > now && s.time.getTime() <= until,
  );
  const noun = insight.noun ?? (insight.isSnow ? RADAR_NOUNS.snow : RADAR_NOUNS.rain);
  hazards.push({
    id: `rain-soon-${timestamp}`,
    level: heavy ? 'warning' : 'watch',
    title: heavy ? t`Starker ${noun} in Kürze` : plural(insight.minutes, { one: `${capitalize(noun)} in # Minuten`, other: `${capitalize(noun)} in # Minuten` }),
    description: heavy
      ? t`Radar zeigt starken ${noun} in etwa ${insight.minutes} Minuten. Schutz suchen und Wege meiden.`
      : t`Radar-Nowcast: ${noun} beginnt in etwa ${insight.minutes} Minuten.`,
    icon: formatPrecipInsightIcon(insight),
    source: t`DWD Radar`,
  });
}

function detectTodaySnowHazard(data: WeatherData, timestamp: number, hazards: WeatherHazard[]): void {
  try {
    const tz = data.location?.timezone || 'UTC';
    const daily = data.daily;
    const day0 = daily.time?.[0];
    const hourlyTimes = data.hourly?.time ?? [];
    const snowArr = data.hourly?.snowfall ?? null;
    
    if (!(day0 instanceof Date) || hourlyTimes.length === 0 || !snowArr) return;

    const dayKey = day0.toLocaleDateString('de-DE', { timeZone: tz });
    const segments = new Set<string>();
    let maxSnow = 0;
    
    for (let i = 0; i < hourlyTimes.length; i++) {
      const t = hourlyTimes[i];
      if (!(t instanceof Date)) continue;
      const localDate = t.toLocaleDateString('de-DE', { timeZone: tz });
      if (localDate !== dayKey) continue;
      const s = snowArr[i] ?? 0;
      if (typeof s !== 'number' || Number.isNaN(s) || s < 0.5) continue;
      
      const hourStr = t.toLocaleTimeString('de-DE', { timeZone: tz, hour: '2-digit', hour12: false });
      const hour = Number(hourStr.slice(0, 2));
      const seg = getHourSegment(hour);
      if (seg) segments.add(seg);
      if (s > maxSnow) maxSnow = s;
    }
    
    const phrase = buildTodayTimePhraseFromSegments(segments);
    if (phrase && maxSnow > 0) {
      const heavy = maxSnow >= 1.5;
      const level: WeatherHazardLevel = heavy ? 'warning' : 'watch';
      const title = heavy ? t`Heftiger Schneefall heute` : t`Schneefall heute`;
      const description = heavy
        ? t`Heftiger Schneefall ${phrase}. Schnell wachsende Schneedecke und schlechte Sicht möglich.`
        : t`Schneefall ${phrase}. Straßen und Wege können glatt werden.`;
      hazards.push({
        id: `snow-today-${timestamp}`,
        level,
        title,
        description,
        icon: 'snowflake',
      });
    }
  } catch { /* ignore */ }
}

function detectTodayTemperatureHazards(data: WeatherData, timestamp: number, hazards: WeatherHazard[]): void {
  try {
    const tz = data.location?.timezone || 'UTC';
    const daily = data.daily;
    const day0 = daily.time?.[0];
    const hourlyTimes = data.hourly?.time ?? [];
    const tempArr = data.hourly?.temperature ?? null;
    
    if (!(day0 instanceof Date) || hourlyTimes.length === 0 || !tempArr) return;

    const dayKey = day0.toLocaleDateString('de-DE', { timeZone: tz });
    const segmentsHeat = new Set<string>();
    let maxTemp = Number.NEGATIVE_INFINITY;
    const segmentsFrost = new Set<string>();
    let minTemp = Number.POSITIVE_INFINITY;
    
    for (let i = 0; i < hourlyTimes.length; i++) {
      const t = hourlyTimes[i];
      if (!(t instanceof Date)) continue;
      const localDate = t.toLocaleDateString('de-DE', { timeZone: tz });
      if (localDate !== dayKey) continue;
      const tempH = tempArr[i];
      if (typeof tempH !== 'number' || Number.isNaN(tempH)) continue;

      const hourStr = t.toLocaleTimeString('de-DE', { timeZone: tz, hour: '2-digit', hour12: false });
      const hour = Number(hourStr.slice(0, 2));
      const seg = getHourSegment(hour);

      if (tempH >= 30 && seg) {
        segmentsHeat.add(seg);
        if (tempH > maxTemp) maxTemp = tempH;
      }

      if (tempH <= -10 && seg) {
        segmentsFrost.add(seg);
        if (tempH < minTemp) minTemp = tempH;
      }
    }

    const heatPhrase = buildTodayTimePhraseFromSegments(segmentsHeat);
    if (heatPhrase && Number.isFinite(maxTemp)) {
      const level: WeatherHazardLevel = maxTemp >= 34 ? 'warning' : 'watch';
      hazards.push({
        id: `heat-today-${timestamp}`,
        level,
        title: t`Starke Hitze heute`,
        description: t`Starke Hitze ${heatPhrase}. Viel trinken, direkte Sonne meiden und auf empfindliche Personen achten.`,
        icon: 'thermometer-hot',
      });
    }

    const frostPhrase = buildTodayTimePhraseFromSegments(segmentsFrost);
    if (frostPhrase && Number.isFinite(minTemp)) {
      const level: WeatherHazardLevel = minTemp <= -15 ? 'warning' : 'watch';
      hazards.push({
        id: `freeze-today-${timestamp}`,
        level,
        title: t`Strenger Frost heute`,
        description: t`Strenger Frost ${frostPhrase}. Sehr niedrige Temperaturen, auf Glätte und Frostschäden achten.`,
        icon: 'thermometer-cold',
      });
    }
  } catch { /* ignore */ }
}

function filterRedundantHazards(data: WeatherData, hazards: WeatherHazard[]): WeatherHazard[] {
  try {
    const daily = data.daily;
    const snowSumArr = daily.snowfallSum;
    const rainSumArr = daily.rainSum;
    const tempMaxArr = daily.temperatureMax;

    const snowSum = snowSumArr && snowSumArr.length > 0 ? snowSumArr[0] : 0;
    const rainSum = rainSumArr && rainSumArr.length > 0 ? rainSumArr[0] : 0;
    const tempMaxToday = tempMaxArr && tempMaxArr.length > 0 ? tempMaxArr[0] : null;

    const hasSnowToday = hazards.some((h) => h.id.startsWith('snow-today-'));
    const hasRainToday = hazards.some((h) => h.id.startsWith('rain-today-'));
    const hasIceToday = hazards.some((h) => h.id.startsWith('ice-today-'));

    if (hasSnowToday) {
      let result = hazards;

      if (hasRainToday) {
        const snowDominates = snowSum >= 0.5 && snowSum >= rainSum;
        const coldDay = typeof tempMaxToday === 'number' && tempMaxToday <= 1.5;
        if (snowDominates || coldDay) {
          result = result.filter((h) => !h.id.startsWith('rain-today-'));
        }
      }

      if (hasIceToday) {
        result = result.filter((h) => !h.id.startsWith('ice-today-'));
      }

      return result;
    }
  } catch { /* ignore */ }

  return hazards;
}
