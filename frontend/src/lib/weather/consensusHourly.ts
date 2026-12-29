import type {
  ConsensusData,
  ConsensusModelWeights,
  ConsensusTerrainType,
  EnsembleData,
  EnsembleHourlyData,
} from '../weatherService';
import { COASTAL_RUN_WEIGHTS, COMPLEX_TERRAIN_RUN_WEIGHTS, TROPICAL_RUN_WEIGHTS } from './consensusTerrain';
import { SLOT_WET_MM } from './slotIcons';
import type { WeatherData } from './types';
import { finiteOrNull, getDateKeyInTimezone } from './utils';

// Hourly values from the consensus: the same three models as the daily consensus (main run and
// ensemble mean per model), the same run and model weights per day. Then each day is aligned
// with the high, low and precipitation of the daily consensus, because those still contain
// the station correction and the peaks of the ensemble runs, which an hourly mean smooths out.
// The result is a WeatherData with these hours, so that times of day, icons and curves
// are calculated with the same functions as for a single model.

const MODELS = ['best_match', 'ecmwf_ifs', 'gfs_seamless'] as const;
type ModelKey = (typeof MODELS)[number];

/** How far the daily consensus may stretch or compress the daily cycle */
const TEMP_SCALE_MIN = 0.5;
const TEMP_SCALE_MAX = 2;
/** Below this range the adjustment only shifts the daily cycle */
const TEMP_FLAT_RANGE = 0.5;
/** Below this sum of the hours (mm) precipitation stays as it is */
const PRECIP_SCALE_FROM = 0.1;
const PRECIP_SCALE_MAX = 4;

export interface ConsensusHourlyInputs {
  /** Place and time zone of the view */
  base: WeatherData;
  /** Main runs of the consensus models with hourly values */
  controls: { model: string; data: WeatherData }[];
  /** Ensembles of the consensus models with hourly means */
  ensembles: EnsembleData[];
  consensus: ConsensusData;
}

/** Share of main run and ensemble by terrain and lead time, as in the daily consensus */
export function consensusRunWeights(
  terrain: ConsensusTerrainType,
  dayIndex: number,
): { control: number; ensemble: number } {
  const table =
    terrain === 'complex'
      ? COMPLEX_TERRAIN_RUN_WEIGHTS
      : terrain === 'coastal'
        ? COASTAL_RUN_WEIGHTS
        : terrain === 'tropical'
          ? TROPICAL_RUN_WEIGHTS
          : null;
  if (!table) return { control: 0.5, ensemble: 0.5 };
  const range = dayIndex <= table.shortRange.maxDay ? table.shortRange : table.longRange;
  return { control: range.controlWeight, ensemble: range.ensembleWeight };
}

type Hourly = WeatherData['hourly'];
type ControlField = (h: Hourly, i: number) => number | null;
type EnsembleField = (e: EnsembleHourlyData, i: number) => number | null;

interface ModelSource {
  model: ModelKey;
  hourly: Hourly | null;
  /** Time in ms → index in the main run */
  controlIndex: Map<number, number>;
  ensemble: EnsembleHourlyData | null;
  /** Time in s → index in the ensemble */
  ensembleIndex: Map<number, number>;
}

const at = (arr: ArrayLike<number> | null | undefined, i: number) => (arr ? finiteOrNull(arr[i]) : null);
const atList = (arr: readonly (number | null)[] | null | undefined, i: number) => (arr ? finiteOrNull(arr[i]) : null);

/** Rain and showers together, as in the ensemble mean */
function controlRain(h: Hourly, i: number): number | null {
  const rain = at(h.rain, i);
  const showers = at(h.showers, i);
  return rain === null && showers === null ? null : (rain ?? 0) + (showers ?? 0);
}

/**
 * Hourly values from the consensus as WeatherData: time axis, days, day and night and
 * weather code from the main run of "Automatisch", place and current values from `base`.
 * Null if there is no main run.
 */
export function buildConsensusHourly({ base, controls, ensembles, consensus }: ConsensusHourlyInputs): WeatherData | null {
  const axis = controls.find((c) => c.model === 'best_match') ?? controls[0];
  const times = axis?.data.hourly?.time;
  if (!axis || !times?.length || !consensus.days.length) return null;
  const tz = base.location.timezone;

  const sources: ModelSource[] = MODELS.map((model) => {
    const hourly = controls.find((c) => c.model === model)?.data.hourly ?? null;
    const ensemble = ensembles.find((e) => e.model === model)?.hourlyMean ?? null;
    return {
      model,
      hourly,
      controlIndex: new Map((hourly?.time ?? []).map((t, i) => [t.getTime(), i])),
      ensemble,
      ensembleIndex: new Map((ensemble?.time ?? []).map((t, i) => [t, i])),
    };
  });

  const dayIndexByDate = new Map(consensus.days.map((d, i) => [d.date, i]));
  const dateKeys = times.map((t) => getDateKeyInTimezone(t, tz));
  const n = times.length;

  /** Weighted mix per hour; NaN outside the consensus days or without values */
  function mix(control: ControlField, ensemble: EnsembleField | null): Float32Array {
    const out = new Float32Array(n).fill(Number.NaN);
    for (let h = 0; h < n; h++) {
      const dayIndex = dayIndexByDate.get(dateKeys[h]);
      if (dayIndex === undefined) continue;
      const day = consensus.days[dayIndex];
      const run = consensusRunWeights(consensus.terrainType, dayIndex);
      const ms = times[h].getTime();
      let sum = 0;
      let total = 0;
      for (const source of sources) {
        const weight = day.weights?.[source.model as keyof ConsensusModelWeights] ?? 0;
        if (weight <= 0) continue;
        const ci = source.controlIndex.get(ms);
        const ei = source.ensembleIndex.get(ms / 1000);
        const c = source.hourly && ci !== undefined ? control(source.hourly, ci) : null;
        const e = ensemble && source.ensemble && ei !== undefined ? ensemble(source.ensemble, ei) : null;
        const value = c !== null && e !== null ? c * run.control + e * run.ensemble : (c ?? e);
        if (value === null) continue;
        sum += value * weight;
        total += weight;
      }
      if (total > 0) out[h] = sum / total;
    }
    return out;
  }

  /** Strongest (or with `pick = Math.min` weakest) value of the weighted main runs */
  function extreme(control: ControlField, pick: (a: number, b: number) => number): Float32Array {
    const out = new Float32Array(n).fill(Number.NaN);
    for (let h = 0; h < n; h++) {
      const dayIndex = dayIndexByDate.get(dateKeys[h]);
      if (dayIndex === undefined) continue;
      const day = consensus.days[dayIndex];
      const ms = times[h].getTime();
      let result: number | null = null;
      for (const source of sources) {
        if ((day.weights?.[source.model as keyof ConsensusModelWeights] ?? 0) <= 0 || !source.hourly) continue;
        const ci = source.controlIndex.get(ms);
        const value = ci === undefined ? null : control(source.hourly, ci);
        if (value !== null) result = result === null ? value : pick(result, value);
      }
      if (result !== null) out[h] = result;
    }
    return out;
  }

  const temperature = mix((h, i) => at(h.temperature, i), (e, i) => atList(e.tempMean, i));
  const precipitation = mix((h, i) => at(h.precipitation, i), (e, i) => atList(e.precipMean, i));
  const rain = mix(controlRain, (e, i) => atList(e.rainMean, i));
  const snowfall = mix((h, i) => at(h.snowfall, i), (e, i) => atList(e.snowMean, i));

  // The mean pushes gusts below the storm threshold: coarse models see them too weakly, and
  // the peaks rarely fall in the same hour (measured on December 23, 2026, over seven days:
  // Feldberg 30 instead of 39 storm hours in "Automatisch", Helgoland 28 instead of 39, Reykjavik 9 instead
  // of 15). So at least the gust of "Automatisch" applies, the model with the finest
  // resolution at the place. The strongest of all runs would be too much, then a single outlier would make
  // a storm (Galway: 30 hours, "Automatisch" none).
  const windGusts = mix((h, i) => at(h.windGusts, i), null).map((mean, h) => {
    const day = consensus.days[dayIndexByDate.get(dateKeys[h]) ?? -1];
    const counts = (day?.weights?.[axis.model as keyof ConsensusModelWeights] ?? 0) > 0;
    const own = counts ? at(axis.data.hourly.windGusts, h) : null;
    return own !== null && own > mean ? own : mean;
  });

  const hoursByDate = groupByDate(dateKeys);
  dryOutDrizzle({ consensus, hoursByDate, times, sources, precipitation, rain, snowfall });
  anchorToDays({ consensus, hoursByDate, temperature, precipitation, rain, snowfall });

  const hourly: Hourly = {
    ...axis.data.hourly,
    temperature,
    humidity: mix((h, i) => at(h.humidity, i), (e, i) => atList(e.humidityMean, i)),
    dewPoint: mix((h, i) => at(h.dewPoint, i), (e, i) => atList(e.dewPointMean, i)),
    precipitationProbability: mix(
      (h, i) => at(h.precipitationProbability, i),
      (e, i) => atList(e.precipProb, i),
    ),
    precipitation,
    rain,
    showers: new Float32Array(n),
    snowfall,
    cloudCover: mix((h, i) => at(h.cloudCover, i), (e, i) => atList(e.cloudCoverMean, i)),
    windSpeed: mix((h, i) => at(h.windSpeed, i), (e, i) => atList(e.windSpeedMean, i)),
    windGusts,
    visibility: mix((h, i) => at(h.visibility, i), null),
    thunderstormProbability: extreme((h, i) => at(h.thunderstormProbability, i), Math.max),
    cape: extreme((h, i) => at(h.cape, i), Math.max),
    liftedIndex: extreme((h, i) => at(h.liftedIndex, i), Math.min),
    // The sunshine share per hour depends on the view's sunshine mix and does not fit this time axis
    sunshineDuration: null,
  };

  return {
    ...axis.data,
    location: base.location,
    current: base.current,
    sunshine: undefined,
    hourly,
  };
}

function groupByDate(dateKeys: string[]): Map<string, number[]> {
  const hoursByDate = new Map<string, number[]>();
  dateKeys.forEach((key, h) => {
    const list = hoursByDate.get(key);
    if (list) list.push(h);
    else hoursByDate.set(key, [h]);
  });
  return hoursByDate;
}

/**
 * If it rains at 2 p.m. in one run and at 4 p.m. in the next, their mean drizzles in both hours:
 * it is wet far more often than any model (measured: Oslo 40 instead of 21 to 27 hours in six
 * days). So each day keeps as many wet hours as the main runs have in the weighted
 * mean: first those on which most runs agree, on a tie the wettest.
 * `anchorToDays` then restores the daily total.
 */
function dryOutDrizzle({
  consensus,
  hoursByDate,
  times,
  sources,
  precipitation,
  rain,
  snowfall,
}: {
  consensus: ConsensusData;
  hoursByDate: Map<string, number[]>;
  times: Date[];
  sources: ModelSource[];
  precipitation: Float32Array;
  rain: Float32Array;
  snowfall: Float32Array;
}) {
  for (const day of consensus.days) {
    const hours = hoursByDate.get(day.date);
    if (!hours) continue;
    let wetSum = 0;
    let total = 0;
    /** Weight of the main runs in which the hour is wet */
    const votes = new Map<number, number>();
    for (const source of sources) {
      const weight = day.weights?.[source.model as keyof ConsensusModelWeights] ?? 0;
      if (weight <= 0 || !source.hourly) continue;
      let known = 0;
      let wet = 0;
      for (const h of hours) {
        const i = source.controlIndex.get(times[h].getTime());
        const amount = i === undefined ? null : at(source.hourly.precipitation, i);
        if (amount === null) continue;
        known++;
        if (amount < SLOT_WET_MM) continue;
        wet++;
        votes.set(h, (votes.get(h) ?? 0) + weight);
      }
      if (known === 0) continue;
      // If a run ends in the middle of the day, its share of wet hours counts
      wetSum += weight * (wet / known) * hours.length;
      total += weight;
    }
    if (total <= 0) continue;

    const likeliest = hours
      .filter((h) => precipitation[h] > 0)
      .sort((a, b) => (votes.get(b) ?? 0) - (votes.get(a) ?? 0) || precipitation[b] - precipitation[a]);
    for (const h of likeliest.slice(Math.round(wetSum / total))) {
      precipitation[h] = 0;
      rain[h] = 0;
      snowfall[h] = 0;
    }
  }
}

/**
 * Aligns each day with the daily consensus: the daily cycle is stretched and shifted
 * so that high and low match, precipitation is scaled so that the daily total matches.
 */
function anchorToDays({
  consensus,
  hoursByDate,
  temperature,
  precipitation,
  rain,
  snowfall,
}: {
  consensus: ConsensusData;
  hoursByDate: Map<string, number[]>;
  temperature: Float32Array;
  precipitation: Float32Array;
  rain: Float32Array;
  snowfall: Float32Array;
}) {
  for (const day of consensus.days) {
    const hours = hoursByDate.get(day.date);
    if (!hours) continue;

    const temps = hours.map((h) => temperature[h]).filter(Number.isFinite);
    const cMax = finiteOrNull(day.tempMax);
    const cMin = finiteOrNull(day.tempMin);
    if (temps.length >= 6 && cMax !== null && cMin !== null) {
      const hMin = Math.min(...temps);
      const hMax = Math.max(...temps);
      const hMid = (hMin + hMax) / 2;
      const cMid = (cMin + cMax) / 2;
      const scale =
        hMax - hMin < TEMP_FLAT_RANGE
          ? 1
          : Math.min(TEMP_SCALE_MAX, Math.max(TEMP_SCALE_MIN, (cMax - cMin) / (hMax - hMin)));
      for (const h of hours) {
        if (Number.isFinite(temperature[h])) temperature[h] = cMid + (temperature[h] - hMid) * scale;
      }
    }

    const sum = hours.reduce((acc, h) => acc + (Number.isFinite(precipitation[h]) ? precipitation[h] : 0), 0);
    const target = finiteOrNull(day.precipSum);
    if (target !== null && sum >= PRECIP_SCALE_FROM) {
      const factor = Math.min(PRECIP_SCALE_MAX, Math.max(0, target / sum));
      for (const h of hours) {
        precipitation[h] *= factor;
        rain[h] *= factor;
        snowfall[h] *= factor;
      }
    }
  }
}
