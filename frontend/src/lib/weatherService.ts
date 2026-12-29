import { fetchWeatherApi } from 'openmeteo';
import type { Location } from './geocodingService';
import { GeocodingService } from './geocodingService';
import { config } from './config';
import { weatherApiThrottler, ensembleApiThrottler } from './requestThrottler';
import { afterBackendWake } from './net/backendWake';
import { fetchSunshine, sunshineHoursByDate } from './weather/sunshine';
import type { IconName } from './icons/glyphs';

// Import from modular weather system
import {
  getWeatherIcon as _getWeatherIcon,
  getWeatherIconPng as _getWeatherIconPng,
  getWeatherDescription as _getWeatherDescription,
  getFogInfo as _getFogInfo,
  getFeelsLikeTemperature as _getFeelsLikeTemperature,
  getPollenAlertLevel as _getPollenAlertLevel,
  getPollenTypeName as _getPollenTypeName,
  getMoonPhase as _getMoonPhase,
  generateDailySummary as _generateDailySummary,
  getThunderstormRisk as _getThunderstormRisk,
  formatTemperature as _formatTemperature,
  formatTime as _formatTime,
  formatDate as _formatDate,
  getWindDirection as _getWindDirection,
  getTemperatureColorClass as _getTemperatureColorClass,
  isAssetIcon as _isAssetIcon,
  getWindPhrase as _getWindPhrase,
  detectHazards,
} from './weather';
import {
  buildDailyDates,
  finiteOrNull,
  getDailyDayRange,
  getDateKeyInTimezone,
} from './weather/utils';
import {
  getForecastDaysForModel,
  getModelShortLabel,
  isMetnoNordicCoverage,
  METNO_NORDIC_OUT_OF_COVERAGE_MESSAGE,
  modelSupportsMinutely15,
} from './weather/models';
import {
  consensusSegmentsCacheKey,
  findSegmentForDay,
  type ConsensusWeightSegmentFractions,
} from './weather/consensusWeightMath';
import {
  COASTAL_RUN_WEIGHTS,
  COMPLEX_TERRAIN_RUN_WEIGHTS,
  TROPICAL_RUN_WEIGHTS,
  getModelWeights,
  getTerrainType,
} from './weather/consensusTerrain';
import { calibrationForDay, correctTemperatures, fetchCalibration } from './weather/stationData';
import { buildConsensusHourly } from './weather/consensusHourly';
import {
  prepareWeatherDataForCache,
  restoreWeatherDataFromCache,
} from './weather/cacheSerialization';
import {
  circularMeanIgnoringMissing,
  meanIgnoringMissing,
  sumIgnoringMissing,
  wetShareIgnoringMissing,
} from './weather/ensembleMath';

// Re-export from modular weather system for direct imports
export * from './weather';

export type WeatherHazardLevel = 'info' | 'watch' | 'warning';

export interface WeatherHazard {
  id: string;
  level: WeatherHazardLevel;
  title: string;
  description: string;
  icon: IconName;
  official?: boolean;
  source?: string;
}

/** List of values from JSON; null (the model does not provide the value) becomes NaN instead of 0. */
function nullableSeries(arr: unknown): Float32Array | null {
  if (!Array.isArray(arr)) return null;
  return Float32Array.from(arr, (v) => (typeof v === 'number' ? v : NaN));
}

export interface WeatherData {
  location: {
    latitude: number;
    longitude: number;
    elevation: number;
    timezone: string;
    timezoneAbbreviation: string;
    name?: string;
    country?: string;
    region?: string;
    regionType?: string;
  };
  minutely15?: {
    time: Date[];
    temperature: Float32Array | null;
    humidity: Float32Array | null;
    precipitation: Float32Array | null;
    rain: Float32Array | null;
    snowfall: Float32Array | null;
    snowfallHeight: Float32Array | null;
    freezingLevelHeight: Float32Array | null;
    sunshineDuration: Float32Array | null;
    weatherCode: Float32Array | null;
    windSpeed: Float32Array | null;
    windDirection: Float32Array | null;
    windGusts: Float32Array | null;
    lightningPotential: Float32Array | null;
    isDay: Float32Array | null;
    precipitationProbability: Float32Array | null;
  };
  current: {
    time: Date;
    temperature: number;
    humidity: number;
    isDay: boolean;
    precipitation: number;
    rain: number;
    showers: number;
    snowfall: number;
    snowDepth?: number; // in meters from API, convert to cm for display
    cloudCover: number;
    windSpeed: number;
    windDirection: number;
    windGusts: number;
    surfacePressure: number;
    weatherCode: number | null;
  };
  hourly: {
    time: Date[];
    temperature: Float32Array | null;
    humidity: Float32Array | null;
    dewPoint: Float32Array | null;
    precipitationProbability: Float32Array | null;
    precipitation: Float32Array | null;
    rain: Float32Array | null;
    showers: Float32Array | null;
    snowfall: Float32Array | null;
    snowDepth?: Float32Array | null; // in meters from API, convert to cm for display
    /** Temperature of the ground surface, for icy surfaces */
    groundTemperature?: Float32Array | null;
    cloudCover: Float32Array | null;
    windSpeed: Float32Array | null;
    windDirection: Float32Array | null;
    windGusts: Float32Array | null;
    isDay: Float32Array | null;
    thunderstormProbability: Float32Array | null;
    weatherCode: Float32Array | null;
    surfacePressure?: Float32Array | null;
    cape?: Float32Array | null;
    liftedIndex?: Float32Array | null;
    visibility?: Float32Array | null;
    freezingLevelHeight?: Float32Array | null;
    /** Cloud cover by altitude in %, not every model provides it */
    cloudCoverLow?: Float32Array | null;
    cloudCoverMid?: Float32Array | null;
    cloudCoverHigh?: Float32Array | null;
    /** Wind at about 3 km altitude (700 hPa): drives showers and rain areas */
    windSpeed700?: Float32Array | null;
    windDirection700?: Float32Array | null;
    /** Seconds of sun in the hour up to the timestamp; only with the sun mix (see `sunshine`) */
    sunshineDuration?: Float32Array | null;
  };
  daily: {
    /** Real instant of local midnight in location.timezone. */
    time: Date[];
    /** Local calendar date per entry (YYYY-MM-DD); missing in old/backend data. */
    dateKey?: string[];
    temperatureMax: Float32Array | null;
    temperatureMin: Float32Array | null;
    sunrise: Date[];
    sunset: Date[];
    daylightDuration: Float32Array | null;
    sunshineDuration: Float32Array | null;
    uvIndexMax: Float32Array | null;
    rainSum: Float32Array | null;
    showersSum: Float32Array | null;
    snowfallSum: Float32Array | null;
    precipitationSum: Float32Array | null;
    precipitationProbabilityMax: Float32Array | null;
    windSpeedMax: Float32Array | null;
    windGustsMax: Float32Array | null;
    windDirectionDominant: Float32Array | null;
    dewPointMax: Float32Array | null;
    dewPointMin: Float32Array | null;
  };
  airQuality?: {
    time: Date[];
    europeanAQI: Float32Array | null;
    pm10: Float32Array | null;
    pm2_5: Float32Array | null;
    nitrogenDioxide: Float32Array | null;
    ozone: Float32Array | null;
    sulphurDioxide: Float32Array | null;
    alderPollen: Float32Array | null;
    birchPollen: Float32Array | null;
    grassPollen: Float32Array | null;
    mugwortPollen: Float32Array | null;
    olivePollen: Float32Array | null;
    ragweedPollen: Float32Array | null;
  };
  hazards?: WeatherHazard[];
  /** Non-fatal hint when the selected model does not fit the location (e.g. metno_nordic outside Nordics). */
  modelWarning?: string;
  precipSourceUntil?: Date | null;
  precipInsight?: import('./weather/types').PrecipInsight | null;
  nowcastSteps?: import('./weather/types').NowcastStep[];
  nowcastPrecipType?: string;
  thunderstormCells?: import('./weather/types').ThunderstormCell[];
  /** Sun mix (satellite + calibrated models); missing as long as it has not been loaded. */
  sunshine?: import('./weather/types').SunshineInfo;
  /** Time of the actual fetch (ms), frontend only. Cache hits keep the original value. */
  fetchedAt?: number;
}

export const WEATHER_NETWORK_ERROR_MESSAGE = 'Keine Verbindung – bitte später erneut versuchen';
const WEATHER_GENERIC_ERROR_MESSAGE = 'Wetterdaten konnten nicht geladen werden';

/**
 * Detect network errors (offline, `TypeError: Failed to fetch`, Firefox "NetworkError…", Safari "Load failed").
 * Other TypeErrors (e.g. "Cannot read properties of null") are programming errors, not network errors.
 */
export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /failed to fetch|networkerror|load failed|network request failed/i.test(msg);
}

/** Visible error message in German; network errors are unified. */
export function toWeatherErrorMessage(err: unknown, fallback: string = WEATHER_GENERIC_ERROR_MESSAGE): string {
  if (isNetworkError(err)) return WEATHER_NETWORK_ERROR_MESSAGE;
  // Do not show programming errors (TypeError/ReferenceError …) with technical English
  if (err instanceof Error && err.message && err.constructor === Error) return err.message;
  return fallback;
}

export interface ModelCompareData {
  model: string;
  label: string;
  data: WeatherData;
}

export interface EnsembleDayData {
  date: string;
  tempMaxMean: number;
  tempMaxMin: number;
  tempMaxMax: number;
  tempMinMean: number;
  tempMinMin: number;
  tempMinMax: number;
  precipMean: number;
  precipMin: number;
  precipMax: number;
  rainMean: number;
  rainMin: number;
  rainMax: number;
  snowMean: number;
  snowMin: number;
  snowMax: number;
  sunshineMean: number;
  sunshineMin: number;
  sunshineMax: number;
  windSpeedMean: number;
  windSpeedMin: number;
  windSpeedMax: number;
  windGustsMean: number;
  windGustsMin: number;
  windGustsMax: number;
  windDirDominant: number;
  dewPointMaxMean: number;
  dewPointMaxMin: number;
  dewPointMaxMax: number;
  dewPointMinMean: number;
  dewPointMinMin: number;
  dewPointMinMax: number;
  fogHoursMean: number;
  fogHoursMin: number;
  fogHoursMax: number;
  precipProb: number;
  memberCount: number;
  sourceModel?: string; // Which model provided this day's data (for fallback tracking)
}

// Means leave out missing member values; null when no member has a value for that hour.
export interface EnsembleHourlyData {
  time: number[];
  tempMean: (number | null)[];
  precipMean: (number | null)[];
  rainMean: (number | null)[];
  snowMean: (number | null)[];
  windSpeedMean: (number | null)[];
  windDirDominant: (number | null)[];
  cloudCoverMean: (number | null)[];
  humidityMean: (number | null)[];
  dewPointMean: (number | null)[];
  precipProb: (number | null)[];
  memberCount: number;
}

export interface EnsembleData {
  model: string;
  label: string;
  days: EnsembleDayData[];
  hourlyMean?: EnsembleHourlyData;
  plume?: {
    time: number[];
    temperature: (number | null)[][];
    precipitation: (number | null)[][];
  };
  supported: boolean;
  error?: string;
}

/** Range of the ECMWF IFS ensemble; every ensemble request loads at least this many days. */
export const ENSEMBLE_FETCH_DAYS = 15;

/**
 * Shared ensemble for hourly and chart view: the same model and the same request
 * per place, shorter views get the first `viewDays` days. ECMWF, because it is the only
 * ensemble that covers 15 days without filling up, and the chart explicitly shows the ECMWF ensemble.
 * The daily list uses the ensemble of the selected model and then fills up with ECMWF.
 */
export function getSharedEnsembleRequest(viewDays: number): { model: string; days: number } {
  return { model: 'ecmwf_ifs', days: Math.min(viewDays, ENSEMBLE_FETCH_DAYS) };
}

/** Copy with at most `days` days (hourly series too); the cache stays unchanged. */
export function trimEnsembleData(data: EnsembleData, days: number): EnsembleData {
  const hours = days * 24;
  const hm = data.hourlyMean;
  return {
    ...data,
    days: data.days.slice(0, days),
    hourlyMean: hm
      ? {
          ...hm,
          time: hm.time.slice(0, hours),
          tempMean: hm.tempMean.slice(0, hours),
          precipMean: hm.precipMean.slice(0, hours),
          rainMean: hm.rainMean.slice(0, hours),
          snowMean: hm.snowMean.slice(0, hours),
          windSpeedMean: hm.windSpeedMean.slice(0, hours),
          windDirDominant: hm.windDirDominant.slice(0, hours),
          cloudCoverMean: hm.cloudCoverMean.slice(0, hours),
          humidityMean: hm.humidityMean.slice(0, hours),
          dewPointMean: hm.dewPointMean.slice(0, hours),
          precipProb: hm.precipProb.slice(0, hours),
        }
      : hm,
    plume: data.plume
      ? {
          time: data.plume.time.slice(0, hours),
          temperature: data.plume.temperature.map((s) => s.slice(0, hours)),
          precipitation: data.plume.precipitation.map((s) => s.slice(0, hours)),
        }
      : data.plume,
  };
}

export interface ConsensusDayConfidence {
  overall: number; // 0-100, overall confidence for this day
  temperature: number; // 0-100
  precipitation: number; // 0-100
  sunshine: number; // 0-100
  wind: number; // 0-100
}

export interface ConsensusDayData {
  date: string;
  // Averaged values across all models
  tempMax: number;
  tempMin: number;
  precipSum: number;
  rainSum: number;
  snowSum: number;
  sunshineHours: number;
  windSpeed: number;
  windGusts: number;
  windDir: number;
  precipProb: number;
  dewPointMax: number;
  dewPointMin: number;
  fogHours: number;
  thunderstormRisk: number; // Max thunderstorm probability for the day (0-100)
  uvIndexMax: number; // Max UV index for the day
  // Spread information (for confidence calculation)
  tempMaxSpread: number; // max - min across models
  tempMinSpread: number;
  precipSpread: number;
  sunshineSpread: number;
  windSpeedSpread: number;
  // Ensemble spread (intra-model uncertainty from ensemble members)
  ensembleTempSpread: number; // Average spread within ensemble runs
  ensemblePrecipSpread: number;
  // Confidence scores
  confidence: ConsensusDayConfidence;
  // Terrain type detected for this location
  terrainType: ConsensusTerrainType;
  weightSource: ConsensusWeightSource;
  weights: ConsensusModelWeights;
  // Source data count
  modelCount: number;
  sourceModels: string[];
}

export type ConsensusTerrainType = 'normal' | 'complex' | 'coastal' | 'tropical';

export type ConsensusWeightSource = 'standard' | 'custom';

export type ConsensusModelWeights = {
  best_match: number;
  ecmwf_ifs: number;
  gfs_seamless: number;
};

export interface FetchConsensusOptions {
  days?: number;
  force?: boolean;
  /** Legacy: one weight set for days 1–14. Ignored when weightSegments is set. */
  modelWeights?: ConsensusModelWeights;
  /** Day-range overrides (1-based inclusive). Uncovered days use terrain defaults. */
  weightSegments?: ConsensusWeightSegmentFractions[];
}

export interface ConsensusData {
  days: ConsensusDayData[];
  modelsUsed: string[];
  loadedAt: number;
  isComplete: boolean; // All models loaded successfully
  weightSource: ConsensusWeightSource;
  weights: ConsensusModelWeights;
  terrainType: ConsensusTerrainType;
}

type ConsensusRawInputs = {
  ensemble: EnsembleData[];
  /** Pairs instead of parallel arrays: if a run is missing, the model assignment is preserved. */
  control: { model: string; data: WeatherData }[];
  successfulModels: string[];
};

export function cloneConsensusModelWeights(
  w: ConsensusModelWeights | Record<string, number>,
): ConsensusModelWeights {
  return {
    best_match: w.best_match ?? 0,
    ecmwf_ifs: w.ecmwf_ifs ?? 0,
    gfs_seamless: w.gfs_seamless ?? 0,
  };
}

/** Cache fingerprint: `std` for terrain defaults, otherwise integer percents / segments. */
export function consensusWeightCacheKey(
  weights?: ConsensusModelWeights,
  segments?: ConsensusWeightSegmentFractions[],
): string {
  if (segments?.length) return consensusSegmentsCacheKey(segments);
  if (!weights) return 'std';
  const a = Math.round(weights.best_match * 100);
  const e = Math.round(weights.ecmwf_ifs * 100);
  const g = Math.round(weights.gfs_seamless * 100);
  return `${a}_${e}_${g}`;
}

export function getConsensusTerrainLabel(terrain: ConsensusTerrainType): string {
  switch (terrain) {
    case 'complex':
      return 'Gebirge';
    case 'coastal':
      return 'Küste';
    case 'tropical':
      return 'Tropen';
    default:
      return 'Flachland';
  }
}

export function formatConsensusModelWeights(weights: ConsensusModelWeights): string {
  return `Auto ${Math.round(weights.best_match * 100)}% · ECMWF ${Math.round(weights.ecmwf_ifs * 100)}% · GFS ${Math.round(weights.gfs_seamless * 100)}%`;
}

export interface FavoritesWeatherData {
  current?: {
    temperature: number | null;
    isDay: boolean;
    cloudCover: number;
    precipitation: number;
    rain: number;
    showers: number;
    snowfall: number;
    weatherCode: number | null;
  };
  daily?: {
    temperatureMax: number | null;
    temperatureMin: number | null;
    /** Today at the place, for the position of sun and moon on the card */
    sunrise: Date | null;
    sunset: Date | null;
  };
  /** IANA time zone of the place, for the local time there */
  timezone?: string;
  error?: string;
}

export interface WeatherIconParams {
  isDay: boolean;
  cloudCover: number;
  precipitation?: number;
  precipitationProbability?: number | null;
  rain?: number;
  showers?: number;
  snowfall?: number;
  sunshineHours?: number;
  temperature?: number | null;
  assumeUnknownSnow?: boolean;
  windSpeed?: number | null;
  windGusts?: number | null;
  // Thunder-related (optional; may be missing depending on model/time step)
  thunderstormProbability?: number | null;
  lightningPotential?: number | null;
  cape?: number | null;
  liftedIndex?: number | null;
}

export class WeatherService {
  private static readonly DEFAULT_PARAMS = {
    latitude: 51.8289, // Oelde coordinates
    longitude: 8.1472,
    daily: [
      "temperature_2m_max",
      "temperature_2m_min",
      "sunrise",
      "sunset",
      "daylight_duration",
      "sunshine_duration",
      "uv_index_max",
      "rain_sum",
      "showers_sum",
      "snowfall_sum",
      "precipitation_sum",
      "precipitation_hours",
      "precipitation_probability_max",
      "wind_speed_10m_max",
      "wind_gusts_10m_max",
      "wind_direction_10m_dominant",
      "dew_point_2m_max",
      "dew_point_2m_min"
    ],
    minutely_15: [
      "temperature_2m",
      "relative_humidity_2m",
      "precipitation",
      "rain",
      "snowfall",
      "snowfall_height",
      "freezing_level_height",
      "sunshine_duration",
      "weather_code",
      "wind_speed_10m",
      "wind_direction_10m",
      "wind_gusts_10m",
      "lightning_potential",
      "is_day",
      "precipitation_probability",
    ],
    hourly: [
      "temperature_2m",
      "relative_humidity_2m",
      "dew_point_2m",
      "precipitation_probability",
      "precipitation",
      "rain",
      "showers",
      "snowfall",
      "snow_depth",
      "cloud_cover",
      "wind_speed_10m",
      "wind_direction_10m",
      "wind_gusts_10m",
      "is_day",
      "thunderstorm_probability",
      "weather_code",
      // Append new variables at the end to avoid shifting existing indices
      "surface_pressure",
      "cape",
      "lifted_index",
      "visibility",
      "freezing_level_height",
      "cloud_cover_low",
      "cloud_cover_mid",
      "cloud_cover_high",
      "wind_speed_700hPa",
      "wind_direction_700hPa",
      "soil_temperature_0cm"
    ],
    current: [
      "temperature_2m",
      "relative_humidity_2m",
      "is_day",
      "precipitation",
      "rain",
      "showers",
      "snowfall",
      "snow_depth",
      "cloud_cover",
      "wind_speed_10m",
      "surface_pressure",
      "wind_direction_10m",
      "wind_gusts_10m",
      "weather_code"
    ],
    forecast_days: 14,
  };

  static async fetchWeatherData(
    latitude?: number,
    longitude?: number,
    locationInfo?: Partial<Location>,
    options?: { force?: boolean; model?: string; includeAirQuality?: boolean }
  ): Promise<WeatherData> {
    const lat = latitude ?? this.DEFAULT_PARAMS.latitude;
    const lon = longitude ?? this.DEFAULT_PARAMS.longitude;
    const model = options?.model ?? "best_match";

    // Check session cache first (unless force refresh)
    if (!options?.force) {
      const cached = this.getFromSessionCache(lat, lon, model);
      if (cached) {
        // Internal requests (consensus, model comparison) save without air quality: then only load that
        if (options?.includeAirQuality !== false && !cached.airQuality) {
          try {
            const aqData = await this.fetchAirQuality(cached.location.latitude, cached.location.longitude);
            if (aqData) {
              const withAq = { ...cached, airQuality: aqData };
              this.setSessionCache(lat, lon, model, withAq);
              return withAq;
            }
          } catch (e) {
            console.warn('Air Quality fetch failed:', e);
          }
        }
        return cached;
      }
    }

    const forecastDays = getForecastDaysForModel(model);
    const supportsMinutely15 = modelSupportsMinutely15(model);

    const baseParams = {
      ...this.DEFAULT_PARAMS,
      forecast_days: forecastDays,
    };
    if (!supportsMinutely15) {
      delete (baseParams as Record<string, unknown>).minutely_15;
    }

    const params = {
      ...baseParams,
      ...(latitude && { latitude }),
      ...(longitude && { longitude }),
      timezone: "auto",
      models: [model],
    };

    const url = "https://api.open-meteo.com/v1/forecast";
    let responses: Awaited<ReturnType<typeof fetchWeatherApi>>;
    try {
      responses = await fetchWeatherApi(url, params);
    } catch (err) {
      console.warn('Open-Meteo forecast fetch failed:', err);
      throw new Error(isNetworkError(err) ? WEATHER_NETWORK_ERROR_MESSAGE : WEATHER_GENERIC_ERROR_MESSAGE);
    }

    if (!responses || responses.length === 0) {
      throw new Error('Keine Wetterdaten erhalten');
    }

    const response = responses[0];

    // Get timezone info
    const utcOffsetSeconds = response.utcOffsetSeconds();


    const current = response.current()!;
    const hourly = response.hourly()!;
    const daily = response.daily()!;
    const minutely15 = (response as any).minutely15 ? (response as any).minutely15() : null;

    // Get sunrise/sunset data
    const sunrise = daily.variables(2)!;
    const sunset = daily.variables(3)!;

    const timezone = response.timezone() || 'UTC';
    const dailyDates = buildDailyDates(
      Number(daily.time()),
      utcOffsetSeconds,
      (Number(daily.timeEnd()) - Number(daily.time())) / daily.interval(),
      timezone,
    );

    const baseData: WeatherData = {
      location: {
        latitude: response.latitude(),
        longitude: response.longitude(),
        elevation: response.elevation(),
        timezone,
        timezoneAbbreviation: response.timezoneAbbreviation() || 'UTC',
        name: locationInfo?.name,
        country: locationInfo?.country,
        region: locationInfo && locationInfo.country_code ?
          GeocodingService.getRegionalInfo(locationInfo as Location) || undefined : undefined,
        regionType: locationInfo && locationInfo.country_code ?
          GeocodingService.getRegionalUnitName(locationInfo as Location) : undefined,
      },
      current: {
        time: new Date(Number(current.time()) * 1000),
        temperature: Number(current.variables(0)!.value()),
        humidity: Math.round(current.variables(1)!.value()),
        isDay: current.variables(2)!.value() === 1,
        precipitation: current.variables(3)!.value(),
        rain: current.variables(4)!.value(),
        showers: current.variables(5)!.value(),
        snowfall: current.variables(6)!.value(),
        snowDepth: current.variables(7)?.value?.() ?? 0,
        cloudCover: Math.round(current.variables(8)!.value()),
        windSpeed: Math.round(current.variables(9)!.value()),
        surfacePressure: Math.round(current.variables(10)!.value()),
        windDirection: Math.round(current.variables(11)!.value()),
        windGusts: Math.round(current.variables(12)!.value()),
        weatherCode: current.variables(13)?.value?.() ?? null,
      },
      hourly: {
        time: [...Array((Number(hourly.timeEnd()) - Number(hourly.time())) / hourly.interval())].map(
          (_, i) => new Date((Number(hourly.time()) + i * hourly.interval()) * 1000)
        ),
        temperature: hourly.variables(0)!.valuesArray(),
        humidity: hourly.variables(1)!.valuesArray(),
        dewPoint: hourly.variables(2)!.valuesArray(),
        precipitationProbability: hourly.variables(3)!.valuesArray(),
        precipitation: hourly.variables(4)!.valuesArray(),
        rain: hourly.variables(5)!.valuesArray(),
        showers: hourly.variables(6)!.valuesArray(),
        snowfall: hourly.variables(7)!.valuesArray(),
        snowDepth: hourly.variables(8)?.valuesArray?.() ?? null,
        cloudCover: hourly.variables(9)!.valuesArray(),
        windSpeed: hourly.variables(10)!.valuesArray(),
        windDirection: hourly.variables(11)!.valuesArray(),
        windGusts: hourly.variables(12)!.valuesArray(),
        isDay: hourly.variables(13)!.valuesArray(),
        thunderstormProbability: hourly.variables(14)?.valuesArray() ?? null,
        weatherCode: hourly.variables(15)?.valuesArray() ?? null,
        surfacePressure: hourly.variables(16)?.valuesArray?.() ?? null,
        cape: hourly.variables(17)?.valuesArray?.() ?? null,
        liftedIndex: hourly.variables(18)?.valuesArray?.() ?? null,
        visibility: hourly.variables(19)?.valuesArray?.() ?? null,
        freezingLevelHeight: hourly.variables(20)?.valuesArray?.() ?? null,
        cloudCoverLow: hourly.variables(21)?.valuesArray?.() ?? null,
        cloudCoverMid: hourly.variables(22)?.valuesArray?.() ?? null,
        cloudCoverHigh: hourly.variables(23)?.valuesArray?.() ?? null,
        windSpeed700: hourly.variables(24)?.valuesArray?.() ?? null,
        windDirection700: hourly.variables(25)?.valuesArray?.() ?? null,
        groundTemperature: hourly.variables(26)?.valuesArray?.() ?? null,
      },
      daily: {
        time: dailyDates.time,
        dateKey: dailyDates.dateKey,
        temperatureMax: daily.variables(0)!.valuesArray(),
        temperatureMin: daily.variables(1)!.valuesArray(),
        sunrise: [...Array(sunrise.valuesInt64Length())].map(
          (_, i) => new Date(Number(sunrise.valuesInt64(i)) * 1000)
        ),
        sunset: [...Array(sunset.valuesInt64Length())].map(
          (_, i) => new Date(Number(sunset.valuesInt64(i)) * 1000)
        ),
        daylightDuration: daily.variables(4)!.valuesArray(),
        sunshineDuration: daily.variables(5)!.valuesArray(),
        uvIndexMax: daily.variables(6)!.valuesArray(),
        rainSum: daily.variables(7)!.valuesArray(),
        showersSum: daily.variables(8)!.valuesArray(),
        snowfallSum: daily.variables(9)!.valuesArray(),
        precipitationSum: daily.variables(10)!.valuesArray(),
        precipitationProbabilityMax: daily.variables(12)!.valuesArray(),
        windSpeedMax: daily.variables(13)!.valuesArray(),
        windGustsMax: daily.variables(14)!.valuesArray(),
        windDirectionDominant: daily.variables(15)!.valuesArray(),
        dewPointMax: daily.variables(16)?.valuesArray() ?? null,
        dewPointMin: daily.variables(17)?.valuesArray() ?? null,
      },
    };

    // Map minutely_15 if available
    if (minutely15) {
      const minutes = [...Array((Number(minutely15.timeEnd()) - Number(minutely15.time())) / minutely15.interval())].map(
        (_: any, i: number) => new Date((Number(minutely15.time()) + i * minutely15.interval()) * 1000)
      );
      (baseData as any).minutely15 = {
        time: minutes,
        temperature: minutely15.variables(0)?.valuesArray?.() ?? null,
        humidity: minutely15.variables(1)?.valuesArray?.() ?? null,
        precipitation: minutely15.variables(2)?.valuesArray?.() ?? null,
        rain: minutely15.variables(3)?.valuesArray?.() ?? null,
        snowfall: minutely15.variables(4)?.valuesArray?.() ?? null,
        snowfallHeight: minutely15.variables(5)?.valuesArray?.() ?? null,
        freezingLevelHeight: minutely15.variables(6)?.valuesArray?.() ?? null,
        sunshineDuration: minutely15.variables(7)?.valuesArray?.() ?? null,
        weatherCode: minutely15.variables(8)?.valuesArray?.() ?? null,
        windSpeed: minutely15.variables(9)?.valuesArray?.() ?? null,
        windDirection: minutely15.variables(10)?.valuesArray?.() ?? null,
        windGusts: minutely15.variables(11)?.valuesArray?.() ?? null,
        lightningPotential: minutely15.variables(12)?.valuesArray?.() ?? null,
        isDay: minutely15.variables(13)?.valuesArray?.() ?? null,
        precipitationProbability: minutely15.variables(14)?.valuesArray?.() ?? null,
      };
    }

    // Fetch Air Quality data from client (user's IP)
    if (options?.includeAirQuality !== false) {
      try {
        const aqData = await this.fetchAirQuality(
          baseData.location.latitude,
          baseData.location.longitude
        );
        if (aqData) {
          baseData.airQuality = aqData;
        }
      } catch (e) {
        console.warn('Air Quality fetch failed:', e);
      }
    }

    if (model === 'metno_nordic' && !isMetnoNordicCoverage(lat, lon)) {
      baseData.modelWarning = METNO_NORDIC_OUT_OF_COVERAGE_MESSAGE;
    }

    const enrichedData = this.enrichWeatherData(baseData);
    enrichedData.fetchedAt = Date.now();

    // Store in session cache for instant re-display
    this.setSessionCache(lat, lon, model, enrichedData);

    return enrichedData;
  }

  /**
   * Fetch Air Quality data directly from Open-Meteo (client-side).
   * Times come as unix seconds, so no local-string parsing in the browser.
   */
  static async fetchAirQuality(
    lat: number,
    lon: number,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<WeatherData['airQuality'] | null> {
    const params = new URLSearchParams({
      latitude: lat.toString(),
      longitude: lon.toString(),
      timezone: 'auto',
      timeformat: 'unixtime',
      hourly: 'european_aqi,pm10,pm2_5,nitrogen_dioxide,ozone,sulphur_dioxide,alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen',
    });

    // Combine caller signal and timeout without AbortSignal.any (older Safari).
    let signal = options?.signal;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (options?.timeoutMs != null && options.timeoutMs > 0) {
      const ctrl = new AbortController();
      const outer = options.signal;
      if (outer?.aborted) ctrl.abort(outer.reason);
      else outer?.addEventListener('abort', () => ctrl.abort(outer.reason), { once: true });
      timer = setTimeout(
        () => ctrl.abort(new DOMException('Timeout', 'TimeoutError')),
        options.timeoutMs,
      );
      signal = ctrl.signal;
    }

    let data: any;
    try {
      const response = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${params}`, { signal });
      if (!response.ok) {
        console.warn('Air Quality API failed:', response.status);
        return null;
      }
      data = await response.json();
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    const hourly = data.hourly;
    if (!hourly || !hourly.time) return null;

    const toFloat32 = (arr: number[] | null): Float32Array | null => {
      if (!arr) return null;
      return new Float32Array(arr);
    };

    return {
      time: hourly.time.map((t: number) => new Date(t * 1000)),
      europeanAQI: toFloat32(hourly.european_aqi),
      pm10: toFloat32(hourly.pm10),
      pm2_5: toFloat32(hourly.pm2_5),
      nitrogenDioxide: toFloat32(hourly.nitrogen_dioxide),
      ozone: toFloat32(hourly.ozone),
      sulphurDioxide: toFloat32(hourly.sulphur_dioxide),
      alderPollen: toFloat32(hourly.alder_pollen),
      birchPollen: toFloat32(hourly.birch_pollen),
      grassPollen: toFloat32(hourly.grass_pollen),
      mugwortPollen: toFloat32(hourly.mugwort_pollen),
      olivePollen: toFloat32(hourly.olive_pollen),
      ragweedPollen: toFloat32(hourly.ragweed_pollen),
    };
  }

  /**
   * Loads weather data for a given place
   * @param location The place for which the weather is to be loaded
   * @returns Promise with weather data
   */
  static async fetchWeatherForLocation(location: Location, options?: { force?: boolean; model?: string; includeAirQuality?: boolean }): Promise<WeatherData> {
    return this.fetchWeatherData(location.latitude, location.longitude, location, options);
  }

  private static enrichWeatherData(data: WeatherData): WeatherData {
    const hazards = detectHazards(data);
    return {
      ...data,
      hazards,
    };
  }


  private static buildTodayTimePhraseFromSegments(segments: Set<string>): string {
    const order = ['nachts', 'morgens', 'mittags', 'nachmittags', 'abends'] as const;
    const label: Record<string, string> = {
      nachts: 'nachts',
      morgens: 'morgens',
      mittags: 'mittags',
      nachmittags: 'nachmittags',
      abends: 'abends',
    };

    const present = order.filter((s) => segments.has(s));
    if (present.length === 0) {
      return '';
    }
    if (present.length >= 4) {
      return 'heute den ganzen Tag';
    }

    type Range = { start: string; end: string };
    const ranges: Range[] = [];
    let currentRange: Range | null = null;
    for (let i = 0; i < order.length; i++) {
      const seg = order[i];
      if (!segments.has(seg)) {
        if (currentRange) {
          ranges.push(currentRange);
          currentRange = null;
        }
        continue;
      }
      if (!currentRange) {
        currentRange = { start: seg, end: seg };
      } else {
        currentRange.end = seg;
      }
    }
    if (currentRange) {
      ranges.push(currentRange);
    }

    const rangeToText = (r: Range, withVon: boolean): string => {
      if (r.start === r.end) {
        return label[r.start];
      }
      if (withVon) {
        return `von ${label[r.start]} bis ${label[r.end]}`;
      }
      return `${label[r.start]} bis ${label[r.end]}`;
    };

    if (ranges.length === 1) {
      const r = ranges[0];
      if (r.start === r.end) {
        return `heute ${label[r.start]}`;
      }
      return `heute von ${label[r.start]} bis ${label[r.end]}`;
    }

    if (ranges.length === 2) {
      const first = ranges[0];
      const second = ranges[1];
      const firstText = first.start === first.end ? label[first.start] : rangeToText(first, true);
      const secondText = second.start === second.end ? label[second.start] : rangeToText(second, true);
      return `heute ${firstText} und dann wieder ${secondText}`;
    }

    return 'heute';
  }


  // Session storage cache for instant re-display
  private static readonly SESSION_CACHE_PREFIX = 'weather_cache_';
  private static readonly SESSION_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
  private static readonly ENSEMBLE_CACHE_TTL = 10 * 60 * 1000; // 10 minutes (ensemble less volatile)
  private static readonly HISTORICAL_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours (historical data doesn't change)
  private static readonly _weatherMemory = new Map<string, { data: WeatherData; timestamp: number }>();
  private static readonly _genericMemory = new Map<string, { data: unknown; timestamp: number }>();

  private static getSessionCacheKey(lat: number, lon: number, model: string): string {
    const key = `${lat.toFixed(2)}_${lon.toFixed(2)}_${model}_v12`;
    return key;
  }   private static getFromSessionCache(lat: number, lon: number, model: string): WeatherData | null {
    try {
      const key = this.getSessionCacheKey(lat, lon, model);
      const mem = this._weatherMemory.get(key);
      if (mem && Date.now() - mem.timestamp <= this.SESSION_CACHE_TTL) {
        return typeof mem.data.fetchedAt === 'number' ? mem.data : { ...mem.data, fetchedAt: mem.timestamp };
      }
      const cached = sessionStorage.getItem(key);
      if (!cached) return null;

      const { data, timestamp } = JSON.parse(cached);
      if (Date.now() - timestamp > this.SESSION_CACHE_TTL) {
        sessionStorage.removeItem(key);
        this._weatherMemory.delete(key);
        return null;
      }

      const restored = restoreWeatherDataFromCache(data) as WeatherData;
      // Old entries without fetchedAt: use the time of the cache entry
      if (typeof restored.fetchedAt !== 'number') restored.fetchedAt = timestamp;
      this._weatherMemory.set(key, { data: restored, timestamp });
      return restored;
    } catch {
      return null;
    }
  }

  private static setSessionCache(lat: number, lon: number, model: string, data: WeatherData): void {
    const key = this.getSessionCacheKey(lat, lon, model);
    const now = Date.now();
    this._weatherMemory.set(key, { data, timestamp: data.fetchedAt ?? now });
    try {
      const serializable = prepareWeatherDataForCache(data);
      sessionStorage.setItem(key, JSON.stringify({
        data: serializable,
        timestamp: data.fetchedAt ?? now,
      }));
    } catch {
      // Ignore storage errors (quota exceeded, etc.)
    }
  }

  // Generic cache helpers for Ensemble and Historical data
  private static getGenericCache<T>(key: string, ttl: number): T | null {
    try {
      const mem = this._genericMemory.get(key);
      if (mem && Date.now() - mem.timestamp <= ttl) {
        return mem.data as T;
      }
      const cached = sessionStorage.getItem(key);
      if (!cached) return null;
      const { data, timestamp } = JSON.parse(cached);
      if (Date.now() - timestamp > ttl) {
        sessionStorage.removeItem(key);
        this._genericMemory.delete(key);
        return null;
      }
      this._genericMemory.set(key, { data, timestamp });
      return data as T;
    } catch {
      return null;
    }
  }

  private static setGenericCache<T>(key: string, data: T): void {
    this._genericMemory.set(key, { data, timestamp: Date.now() });
    try {
      sessionStorage.setItem(key, JSON.stringify({ data, timestamp: Date.now() }));
    } catch {
      // Ignore storage errors
    }
  }

  /**
   * Fetch weather data for multiple locations in parallel.
   * Direct Open-Meteo calls from client (user's IP) to avoid server-side rate limits.
   */
  static async fetchWeatherBatch(
    locations: Array<{ lat: number; lon: number }>,
    options?: { model?: string; days?: number }
  ): Promise<Map<string, WeatherData | null>> {
    const results = new Map<string, WeatherData | null>();

    if (locations.length === 0) {
      return results;
    }

    // Fetch all locations with throttling to avoid 429 rate limits
    const fetchResults = await weatherApiThrottler.throttleAll(
      locations.map((loc) => async () => {
        const key = `${loc.lat.toFixed(4)}_${loc.lon.toFixed(4)}`;
        try {
          const weatherData = await this.fetchWeatherData(
            loc.lat,
            loc.lon,
            undefined,
            { model: options?.model, includeAirQuality: false }
          );
          return { key, data: weatherData };
        } catch (e) {
          console.warn(`Failed to fetch weather for ${key}:`, e);
          return { key, data: null as WeatherData | null };
        }
      })
    );
    for (const result of fetchResults) {
      if (result.status === 'fulfilled') {
        results.set(result.value.key, result.value.data);
      }
    }

    return results;
  }

  /**
   * Lightweight weather data for favorites display only.
   * Contains only the minimal data needed for the favorites cards.
   */
  static readonly FAVORITES_WEATHER_FIELDS = {
    current: ['temperature_2m', 'is_day', 'cloud_cover', 'precipitation', 'rain', 'showers', 'snowfall', 'weather_code'],
    daily: ['temperature_2m_max', 'temperature_2m_min', 'sunrise', 'sunset'],
  } as const;

  /**
   * Fetch lightweight weather data for multiple locations in a SINGLE request.
   * Uses Open-Meteo's multi-location feature to batch all favorites into one API call.
   * Only fetches the minimal data needed for favorites display (current temp, daily min/max, icon data).
   * 
   * @param locations Array of coordinates
   * @returns Map keyed by "lat_lon" with lightweight weather data
   */
  static async fetchFavoritesWeatherBatch(
    locations: Array<{ lat: number; lon: number }>
  ): Promise<Map<string, FavoritesWeatherData>> {
    const results = new Map<string, FavoritesWeatherData>();

    if (locations.length === 0) {
      return results;
    }

    // Build comma-separated coordinate lists for multi-location request
    const latitudes = locations.map(l => l.lat.toFixed(4)).join(',');
    const longitudes = locations.map(l => l.lon.toFixed(4)).join(',');

    const params = new URLSearchParams({
      latitude: latitudes,
      longitude: longitudes,
      current: this.FAVORITES_WEATHER_FIELDS.current.join(','),
      daily: this.FAVORITES_WEATHER_FIELDS.daily.join(','),
      timezone: 'auto',
      // Sun times as real points in time instead of local time text
      timeformat: 'unixtime',
      forecast_days: '1',
    });

    const url = `https://api.open-meteo.com/v1/forecast?${params}`;
    const instant = (seconds: unknown): Date | null =>
      typeof seconds === 'number' && Number.isFinite(seconds) ? new Date(seconds * 1000) : null;

    try {
      const response = await fetch(url);
      if (!response.ok) {
        console.warn('Favorites weather batch request failed:', response.status);
        return results;
      }

      const data = await response.json();

      // Open-Meteo returns array for multi-location, single object for single location
      const responseArray = Array.isArray(data) ? data : [data];

      for (let i = 0; i < locations.length && i < responseArray.length; i++) {
        const loc = locations[i];
        const raw = responseArray[i];
        const key = `${loc.lat.toFixed(4)}_${loc.lon.toFixed(4)}`;

        if (!raw || !raw.current) {
          results.set(key, { error: 'No data' });
          continue;
        }

        results.set(key, {
          current: {
            temperature: raw.current.temperature_2m ?? null,
            isDay: raw.current.is_day === 1,
            cloudCover: raw.current.cloud_cover ?? 0,
            precipitation: raw.current.precipitation ?? 0,
            rain: raw.current.rain ?? 0,
            showers: raw.current.showers ?? 0,
            snowfall: raw.current.snowfall ?? 0,
            weatherCode: raw.current.weather_code ?? null,
          },
          daily: {
            temperatureMax: raw.daily?.temperature_2m_max?.[0] ?? null,
            temperatureMin: raw.daily?.temperature_2m_min?.[0] ?? null,
            sunrise: instant(raw.daily?.sunrise?.[0]),
            sunset: instant(raw.daily?.sunset?.[0]),
          },
          timezone: typeof raw.timezone === 'string' ? raw.timezone : undefined,
        });
      }
    } catch (e) {
      console.warn('Favorites weather batch request error:', e);
    }

    return results;
  }

  /**
   * Helper to map raw backend JSON to WeatherData structure
   */
  private static mapRawToWeatherData(raw: any): WeatherData {
    const wd: WeatherData = {
      location: {
        latitude: raw.location.latitude,
        longitude: raw.location.longitude,
        elevation: raw.location.elevation,
        timezone: raw.location.timezone,
        timezoneAbbreviation: raw.location.timezoneAbbreviation,
        name: raw.location.name,
        country: raw.location.country,
        region: raw.location.region,
        regionType: raw.location.regionType,
      },
      current: {
        time: new Date(raw.current.time),
        temperature: Number(raw.current.temperature),
        humidity: Math.round(raw.current.humidity),
        isDay: !!raw.current.isDay,
        precipitation: raw.current.precipitation,
        rain: raw.current.rain,
        showers: raw.current.showers,
        snowfall: raw.current.snowfall,
        snowDepth: raw.current.snowDepth ?? 0,
        cloudCover: Math.round(raw.current.cloudCover),
        windSpeed: Math.round(raw.current.windSpeed),
        windDirection: Math.round(raw.current.windDirection),
        windGusts: Math.round(raw.current.windGusts),
        surfacePressure: Math.round(raw.current.surfacePressure),
        weatherCode: typeof raw.current.weatherCode === 'number' ? raw.current.weatherCode : null,
      },
      hourly: {
        time: (raw.hourly.time || []).map((t: string) => new Date(t)),
        temperature: raw.hourly.temperature ? new Float32Array(raw.hourly.temperature) : null,
        humidity: raw.hourly.humidity ? new Float32Array(raw.hourly.humidity) : null,
        dewPoint: raw.hourly.dewPoint ? new Float32Array(raw.hourly.dewPoint) : null,
        precipitationProbability: raw.hourly.precipitationProbability ? new Float32Array(raw.hourly.precipitationProbability) : null,
        precipitation: raw.hourly.precipitation ? new Float32Array(raw.hourly.precipitation) : null,
        rain: raw.hourly.rain ? new Float32Array(raw.hourly.rain) : null,
        showers: raw.hourly.showers ? new Float32Array(raw.hourly.showers) : null,
        snowfall: raw.hourly.snowfall ? new Float32Array(raw.hourly.snowfall) : null,
        snowDepth: raw.hourly.snowDepth ? new Float32Array(raw.hourly.snowDepth) : null,
        groundTemperature: nullableSeries(raw.hourly.groundTemperature),
        cloudCover: raw.hourly.cloudCover ? new Float32Array(raw.hourly.cloudCover) : null,
        windSpeed: raw.hourly.windSpeed ? new Float32Array(raw.hourly.windSpeed) : null,
        windDirection: raw.hourly.windDirection ? new Float32Array(raw.hourly.windDirection) : null,
        windGusts: raw.hourly.windGusts ? new Float32Array(raw.hourly.windGusts) : null,
        isDay: raw.hourly.isDay ? new Float32Array(raw.hourly.isDay) : null,
        thunderstormProbability: raw.hourly.thunderstormProbability ? new Float32Array(raw.hourly.thunderstormProbability) : null,
        weatherCode: raw.hourly.weatherCode ? new Float32Array(raw.hourly.weatherCode) : null,
        surfacePressure: raw.hourly?.surfacePressure ? new Float32Array(raw.hourly.surfacePressure) : null,
        cape: raw.hourly.cape ? new Float32Array(raw.hourly.cape) : null,
        liftedIndex: raw.hourly.liftedIndex ? new Float32Array(raw.hourly.liftedIndex) : null,
        visibility: raw.hourly.visibility ? new Float32Array(raw.hourly.visibility) : null,
        freezingLevelHeight: nullableSeries(raw.hourly.freezingLevelHeight),
        cloudCoverLow: nullableSeries(raw.hourly.cloudCoverLow),
        cloudCoverMid: nullableSeries(raw.hourly.cloudCoverMid),
        cloudCoverHigh: nullableSeries(raw.hourly.cloudCoverHigh),
        windSpeed700: nullableSeries(raw.hourly.windSpeed700hPa),
        windDirection700: nullableSeries(raw.hourly.windDirection700hPa),
      },
      daily: {
        time: (raw.daily.time || []).map((t: string) => new Date(t)),
        temperatureMax: raw.daily.temperatureMax ? new Float32Array(raw.daily.temperatureMax) : null,
        temperatureMin: raw.daily.temperatureMin ? new Float32Array(raw.daily.temperatureMin) : null,
        sunrise: (raw.daily.sunrise || []).map((t: string) => new Date(t)),
        sunset: (raw.daily.sunset || []).map((t: string) => new Date(t)),
        daylightDuration: raw.daily.daylightDuration ? new Float32Array(raw.daily.daylightDuration) : null,
        sunshineDuration: raw.daily.sunshineDuration ? new Float32Array(raw.daily.sunshineDuration) : null,
        uvIndexMax: raw.daily.uvIndexMax ? new Float32Array(raw.daily.uvIndexMax) : null,
        rainSum: raw.daily.rainSum ? new Float32Array(raw.daily.rainSum) : null,
        showersSum: raw.daily.showersSum ? new Float32Array(raw.daily.showersSum) : null,
        snowfallSum: raw.daily.snowfallSum ? new Float32Array(raw.daily.snowfallSum) : null,
        precipitationSum: raw.daily.precipitationSum ? new Float32Array(raw.daily.precipitationSum) : null,
        precipitationProbabilityMax: raw.daily.precipitationProbabilityMax ? new Float32Array(raw.daily.precipitationProbabilityMax) : null,
        windSpeedMax: raw.daily.windSpeedMax ? new Float32Array(raw.daily.windSpeedMax) : null,
        windGustsMax: raw.daily.windGustsMax ? new Float32Array(raw.daily.windGustsMax) : null,
        windDirectionDominant: raw.daily.windDirectionDominant ? new Float32Array(raw.daily.windDirectionDominant) : null,
        dewPointMax: raw.daily.dewPointMax ? new Float32Array(raw.daily.dewPointMax) : null,
        dewPointMin: raw.daily.dewPointMin ? new Float32Array(raw.daily.dewPointMin) : null,
      }
    };

    // Map optional minutely15
    if (raw.minutely15 && Array.isArray(raw.minutely15.time)) {
      (wd as any).minutely15 = {
        time: (raw.minutely15.time || []).map((t: string) => new Date(t)),
        temperature: raw.minutely15.temperature ? new Float32Array(raw.minutely15.temperature) : null,
        humidity: raw.minutely15.humidity ? new Float32Array(raw.minutely15.humidity) : null,
        precipitation: raw.minutely15.precipitation ? new Float32Array(raw.minutely15.precipitation) : null,
        rain: raw.minutely15.rain ? new Float32Array(raw.minutely15.rain) : null,
        snowfall: raw.minutely15.snowfall ? new Float32Array(raw.minutely15.snowfall) : null,
        snowfallHeight: raw.minutely15.snowfallHeight ? new Float32Array(raw.minutely15.snowfallHeight) : null,
        freezingLevelHeight: raw.minutely15.freezingLevelHeight ? new Float32Array(raw.minutely15.freezingLevelHeight) : null,
        sunshineDuration: raw.minutely15.sunshineDuration ? new Float32Array(raw.minutely15.sunshineDuration) : null,
        weatherCode: raw.minutely15.weatherCode ? new Float32Array(raw.minutely15.weatherCode) : null,
        windSpeed: raw.minutely15.windSpeed ? new Float32Array(raw.minutely15.windSpeed) : null,
        windDirection: raw.minutely15.windDirection ? new Float32Array(raw.minutely15.windDirection) : null,
        windGusts: raw.minutely15.windGusts ? new Float32Array(raw.minutely15.windGusts) : null,
        lightningPotential: raw.minutely15.lightningPotential ? new Float32Array(raw.minutely15.lightningPotential) : null,
        isDay: raw.minutely15.isDay ? new Float32Array(raw.minutely15.isDay) : null,
      };
    }

    return wd;
  }

  /**
   * Maps regular model names to their ensemble equivalents
   */
  static mapToEnsembleModel(model: string): string {
    switch (model.toLowerCase()) {
      case 'best_match':
      case '':
        return 'icon_seamless';
      case 'ecmwf_ifs':
        return 'ecmwf_ifs025';
      case 'ecmwf_aifs025_single':
        return 'ecmwf_aifs025';
      case 'gfs_seamless':
        return 'gfs_seamless';
      case 'icon_seamless':
      case 'icon_d2':
        return 'icon_seamless';
      case 'gem_seamless':
      case 'gem_global':
        return 'gem_global';
      default:
        return '';
    }
  }

  /**
   * Returns a human-readable label for a model
   */
  private static getModelLabel(model: string): string {
    return getModelShortLabel(model);
  }

  /**
   * Mean, min, max from ensemble member values.
   * Uses NaN when no data — never [0,0,0], which would falsely drag consensus temperatures down.
   */
  private static calcStats(values: number[]): [number, number, number] {
    if (values.length === 0) return [NaN, NaN, NaN];
    const valid = values.filter(v => typeof v === 'number' && !Number.isNaN(v));
    if (valid.length === 0) return [NaN, NaN, NaN];
    const sum = valid.reduce((a, b) => a + b, 0);
    const mean = sum / valid.length;
    const min = Math.min(...valid);
    const max = Math.max(...valid);
    return [mean, min, max];
  }

  /**
   * Calculate circular mean for wind direction
   */
  private static circularMean(angles: number[]): number {
    if (angles.length === 0) return NaN;
    let sinSum = 0, cosSum = 0;
    for (const a of angles) {
      const rad = (a * Math.PI) / 180;
      sinSum += Math.sin(rad);
      cosSum += Math.cos(rad);
    }
    let mean = (Math.atan2(sinSum / angles.length, cosSum / angles.length) * 180) / Math.PI;
    if (mean < 0) mean += 360;
    return mean;
  }

  /**
   * Extract member values from ensemble response for a specific day
   */
  private static extractMemberValues(
    daily: Record<string, unknown>,
    param: string,
    dayIndex: number
  ): number[] {
    const values: number[] = [];
    // Control run
    const control = daily[param];
    if (Array.isArray(control) && dayIndex < control.length) {
      const v = control[dayIndex];
      if (typeof v === 'number' && !isNaN(v)) values.push(v);
    }
    // Members
    for (let m = 1; m <= 99; m++) {
      const key = `${param}_member${m.toString().padStart(2, '0')}`;
      const arr = daily[key];
      if (!Array.isArray(arr)) break;
      if (dayIndex < arr.length) {
        const v = arr[dayIndex];
        if (typeof v === 'number' && !isNaN(v)) values.push(v);
      }
    }
    return values;
  }

  /**
   * Extract hourly values for a specific day and calculate sum per member
   */
  private static extractHourlyDailySumPerMember(
    hourly: Record<string, unknown>,
    param: string,
    dayIndex: number,
    numDays: number
  ): number[] {
    const timeArr = hourly['time'] as string[] | undefined;
    if (!timeArr) return [];
    const hoursPerDay = Math.floor(timeArr.length / numDays);
    const startIdx = dayIndex * hoursPerDay;
    const endIdx = startIdx + hoursPerDay;

    const memberSums: number[] = [];
    // Control
    const control = hourly[param];
    if (Array.isArray(control)) {
      let sum = 0;
      for (let i = startIdx; i < endIdx && i < control.length; i++) {
        const v = control[i];
        if (typeof v === 'number' && !isNaN(v)) sum += v;
      }
      memberSums.push(sum);
    }
    // Members
    for (let m = 1; m <= 99; m++) {
      const key = `${param}_member${m.toString().padStart(2, '0')}`;
      const arr = hourly[key];
      if (!Array.isArray(arr)) break;
      let sum = 0;
      for (let i = startIdx; i < endIdx && i < arr.length; i++) {
        const v = arr[i];
        if (typeof v === 'number' && !isNaN(v)) sum += v;
      }
      memberSums.push(sum);
    }
    return memberSums;
  }

  /**
   * Extract fog hours per member (visibility < 1000m)
   */
  private static extractHourlyFogHoursPerMember(
    hourly: Record<string, unknown>,
    dayIndex: number,
    numDays: number
  ): number[] {
    const timeArr = hourly['time'] as string[] | undefined;
    if (!timeArr) return [];
    const hoursPerDay = Math.floor(timeArr.length / numDays);
    const startIdx = dayIndex * hoursPerDay;
    const endIdx = startIdx + hoursPerDay;

    const memberFogHours: number[] = [];
    // Control
    const control = hourly['visibility'];
    if (Array.isArray(control)) {
      let fogHours = 0;
      for (let i = startIdx; i < endIdx && i < control.length; i++) {
        const v = control[i];
        if (typeof v === 'number' && v < 1000) fogHours++;
      }
      memberFogHours.push(fogHours);
    }
    // Members
    for (let m = 1; m <= 99; m++) {
      const key = `visibility_member${m.toString().padStart(2, '0')}`;
      const arr = hourly[key];
      if (!Array.isArray(arr)) break;
      let fogHours = 0;
      for (let i = startIdx; i < endIdx && i < arr.length; i++) {
        const v = arr[i];
        if (typeof v === 'number' && v < 1000) fogHours++;
      }
      memberFogHours.push(fogHours);
    }
    return memberFogHours;
  }

  private static buildEnsemblePlume(
    hourly: Record<string, unknown>,
    utcOffsetSeconds?: number,
  ): EnsembleData['plume'] {
    const timeArr = hourly['time'];
    if (!Array.isArray(timeArr) || timeArr.length === 0) return undefined;

    // Open-Meteo writes local wall times with one fixed offset for the whole
    // response (even across a DST change), so subtracting it is exact.
    const hasOffset = typeof utcOffsetSeconds === 'number' && Number.isFinite(utcOffsetSeconds);
    const time: number[] = timeArr.map((t) => {
      const parsed = hasOffset
        ? new Date(Date.parse(`${String(t)}Z`) - utcOffsetSeconds * 1000)
        : new Date(String(t));
      return Number.isFinite(parsed.getTime())
        ? Math.floor(parsed.getTime() / 1000)
        : 0;
    });

    // Missing member values stay null, the plume draws gaps there
    const extractSeries = (base: string): (number | null)[][] => {
      const arrays: (number | null)[][] = [];
      const control = hourly[base];
      if (Array.isArray(control)) {
        arrays.push(control.map(finiteOrNull));
      }
      for (let m = 1; m <= 99; m++) {
        const key = `${base}_member${m.toString().padStart(2, '0')}`;
        const arr = hourly[key];
        if (!Array.isArray(arr)) break;
        arrays.push(arr.map(finiteOrNull));
      }
      return arrays;
    };

    const temperature = extractSeries('temperature_2m');
    if (temperature.length === 0) return undefined;
    return {
      time,
      temperature,
      precipitation: extractSeries('precipitation'),
    };
  }

  /**
   * Aggregate hourly mean values across all ensemble members
   */
  private static aggregateEnsembleHourlyMean(
    hourly: Record<string, unknown>
  ): EnsembleHourlyData | undefined {
    const timeArr = hourly['time'] as string[] | undefined;
    if (!timeArr || timeArr.length === 0) return undefined;

    const numHours = timeArr.length;

    // Helper to extract all member arrays for a parameter; missing values stay null
    const extractAllMemberArrays = (baseParam: string): (number | null)[][] => {
      const arrays: (number | null)[][] = [];
      // Control run
      const control = hourly[baseParam];
      if (Array.isArray(control)) {
        arrays.push(control.map(finiteOrNull));
      }
      // Members
      for (let m = 1; m <= 99; m++) {
        const key = `${baseParam}_member${m.toString().padStart(2, '0')}`;
        const arr = hourly[key];
        if (!Array.isArray(arr)) break;
        arrays.push(arr.map(finiteOrNull));
      }
      return arrays;
    };

    // All member values at one hour index (members without that hour count as missing)
    const valuesAtHour = (arrays: (number | null)[][], hourIdx: number): (number | null)[] =>
      arrays.map(arr => (hourIdx < arr.length ? arr[hourIdx] : null));

    const calcMeanAtHour = (arrays: (number | null)[][], hourIdx: number) =>
      meanIgnoringMissing(valuesAtHour(arrays, hourIdx));
    const calcPrecipProbAtHour = (arrays: (number | null)[][], hourIdx: number) =>
      wetShareIgnoringMissing(valuesAtHour(arrays, hourIdx));
    const calcDominantWindDir = (arrays: (number | null)[][], hourIdx: number) =>
      circularMeanIgnoringMissing(valuesAtHour(arrays, hourIdx));

    // Extract all member data
    const tempArrays = extractAllMemberArrays('temperature_2m');
    const precipArrays = extractAllMemberArrays('precipitation');
    const rainArrays = extractAllMemberArrays('rain');
    const showersArrays = extractAllMemberArrays('showers');
    const snowArrays = extractAllMemberArrays('snowfall');
    const windSpeedArrays = extractAllMemberArrays('wind_speed_10m');
    const windDirArrays = extractAllMemberArrays('wind_direction_10m');
    const cloudArrays = extractAllMemberArrays('cloud_cover');
    const humidityArrays = extractAllMemberArrays('relative_humidity_2m');
    const dewPointArrays = extractAllMemberArrays('dew_point_2m');

    // Build result arrays
    const time: number[] = [];
    const tempMean: (number | null)[] = [];
    const precipMean: (number | null)[] = [];
    const rainMean: (number | null)[] = [];
    const snowMean: (number | null)[] = [];
    const windSpeedMean: (number | null)[] = [];
    const windDirDominant: (number | null)[] = [];
    const cloudCoverMean: (number | null)[] = [];
    const humidityMean: (number | null)[] = [];
    const dewPointMean: (number | null)[] = [];
    const precipProb: (number | null)[] = [];

    for (let h = 0; h < numHours; h++) {
      // Parse time string to unix timestamp
      const parsed = new Date(timeArr[h]);
      time.push(Math.floor(parsed.getTime() / 1000));

      tempMean.push(calcMeanAtHour(tempArrays, h));
      precipMean.push(calcMeanAtHour(precipArrays, h));

      // Rain = rain + showers; a missing part counts as absent, both missing → null
      const rainVal = calcMeanAtHour(rainArrays, h);
      const showersVal = calcMeanAtHour(showersArrays, h);
      rainMean.push(sumIgnoringMissing(rainVal, showersVal));

      snowMean.push(calcMeanAtHour(snowArrays, h));
      windSpeedMean.push(calcMeanAtHour(windSpeedArrays, h));
      windDirDominant.push(calcDominantWindDir(windDirArrays, h));
      cloudCoverMean.push(calcMeanAtHour(cloudArrays, h));
      humidityMean.push(calcMeanAtHour(humidityArrays, h));
      dewPointMean.push(calcMeanAtHour(dewPointArrays, h));
      precipProb.push(calcPrecipProbAtHour(precipArrays, h));
    }

    return {
      time,
      tempMean,
      precipMean,
      rainMean,
      snowMean,
      windSpeedMean,
      windDirDominant,
      cloudCoverMean,
      humidityMean,
      dewPointMean,
      precipProb,
      memberCount: tempArrays.length,
    };
  }

  /**
   * Calculate precipitation probability (percentage of members with >= 0.1mm).
   * Members without a valid value are left out; NaN when none has one, like calcStats.
   */
  private static calculatePrecipProbability(
    daily: Record<string, unknown>,
    dayIndex: number
  ): number {
    const values: unknown[] = [];
    // Control
    const control = daily['precipitation_sum'];
    if (Array.isArray(control) && dayIndex < control.length) values.push(control[dayIndex]);
    // Members
    for (let m = 1; m <= 99; m++) {
      const key = `precipitation_sum_member${m.toString().padStart(2, '0')}`;
      const arr = daily[key];
      if (!Array.isArray(arr)) break;
      if (dayIndex < arr.length) values.push(arr[dayIndex]);
    }
    return wetShareIgnoringMissing(values) ?? NaN;
  }

  /**
   * Fetch ensemble data (mean/min/max of all members) for a single model
   * Direct Open-Meteo call from client (user's IP) to avoid server-side rate limits
   */
  static async fetchEnsembleData(
    lat: number,
    lon: number,
    model: string,
    options?: { days?: number; force?: boolean }
  ): Promise<EnsembleData | null> {
    const ensembleModel = this.mapToEnsembleModel(model);
    if (!ensembleModel) {
      return {
        model,
        label: this.getModelLabel(model),
        days: [],
        supported: false,
        error: 'Ensemble not available for this model',
      };
    }

    // Always load at least ENSEMBLE_FETCH_DAYS: one request per place and model serves all views
    const days = options?.days || 14;
    const fetchDays = Math.max(days, ENSEMBLE_FETCH_DAYS);
    const cacheKey = this.ensembleCacheKey(lat, lon, model, fetchDays);

    // Check cache first (unless force refresh)
    if (!options?.force) {
      const cached = this.getGenericCache<EnsembleData>(cacheKey, this.ENSEMBLE_CACHE_TTL);
      if (cached) return trimEnsembleData(cached, days);
      const inflight = this._ensembleInFlight.get(cacheKey);
      if (inflight) return inflight.then((r) => (r ? trimEnsembleData(r, days) : null));
    }

    const promise = this._fetchEnsembleDataImpl(lat, lon, model, ensembleModel, fetchDays, cacheKey);
    this._ensembleInFlight.set(cacheKey, promise);
    promise.finally(() => {
      if (this._ensembleInFlight.get(cacheKey) === promise) this._ensembleInFlight.delete(cacheKey);
    });
    return promise.then((r) => (r ? trimEnsembleData(r, days) : null));
  }

  private static readonly _ensembleInFlight = new Map<string, Promise<EnsembleData | null>>();

  private static ensembleCacheKey(lat: number, lon: number, model: string, fetchDays: number): string {
    // v2: plume times are real UTC instants (before: parsed in the browser zone)
    return `ensemble_v2_${lat.toFixed(2)}_${lon.toFixed(2)}_${model}_${fetchDays}`;
  }

  private static async _fetchEnsembleDataImpl(
    lat: number,
    lon: number,
    model: string,
    ensembleModel: string,
    days: number,
    cacheKey: string,
  ): Promise<EnsembleData | null> {
    try {
      const params = new URLSearchParams({
        latitude: lat.toFixed(6),
        longitude: lon.toFixed(6),
        timezone: 'auto',
        forecast_days: days.toString(),
        models: ensembleModel,
        daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,sunshine_duration,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,dew_point_2m_max,dew_point_2m_min',
        hourly: 'visibility,temperature_2m,precipitation,rain,showers,snowfall,cloud_cover,relative_humidity_2m,dew_point_2m,wind_speed_10m,wind_direction_10m',
      });

      const response = await fetch(`https://ensemble-api.open-meteo.com/v1/ensemble?${params}`);
      if (!response.ok) {
        console.warn('Ensemble API failed:', response.status);
        return null;
      }

      const data = await response.json();
      const daily = data.daily || {};
      const hourly = data.hourly || {};
      const timeArr = daily.time || [];
      const numDays = timeArr.length;

      const result: EnsembleData = {
        model,
        label: this.getModelLabel(model),
        days: [],
        supported: true,
      };

      for (let i = 0; i < numDays; i++) {
        const tempMaxValues = this.extractMemberValues(daily, 'temperature_2m_max', i);
        const tempMinValues = this.extractMemberValues(daily, 'temperature_2m_min', i);
        const precipValues = this.extractMemberValues(daily, 'precipitation_sum', i);
        const sunshineValues = this.extractMemberValues(daily, 'sunshine_duration', i).map(v => v / 3600);
        const windValues = this.extractMemberValues(daily, 'wind_speed_10m_max', i);
        const windGustsValues = this.extractMemberValues(daily, 'wind_gusts_10m_max', i);
        const windDirValues = this.extractMemberValues(daily, 'wind_direction_10m_dominant', i);
        const dewMaxValues = this.extractMemberValues(daily, 'dew_point_2m_max', i);
        const dewMinValues = this.extractMemberValues(daily, 'dew_point_2m_min', i);
        const fogHoursValues = this.extractHourlyFogHoursPerMember(hourly, i, numDays);
        const rainValues = this.extractHourlyDailySumPerMember(hourly, 'rain', i, numDays);
        const snowValues = this.extractHourlyDailySumPerMember(hourly, 'snowfall', i, numDays);

        const [tempMaxMean, tempMaxMin, tempMaxMax] = this.calcStats(tempMaxValues);
        const [tempMinMean, tempMinMin, tempMinMax] = this.calcStats(tempMinValues);
        const [precipMean, precipMin, precipMax] = this.calcStats(precipValues);
        const [sunshineMean, sunshineMin, sunshineMax] = this.calcStats(sunshineValues);
        const [windSpeedMean, windSpeedMin, windSpeedMax] = this.calcStats(windValues);
        const [windGustsMean, windGustsMin, windGustsMax] = this.calcStats(windGustsValues);
        const [dewPointMaxMean, dewPointMaxMin, dewPointMaxMax] = this.calcStats(dewMaxValues);
        const [dewPointMinMean, dewPointMinMin, dewPointMinMax] = this.calcStats(dewMinValues);
        const [fogHoursMean, fogHoursMin, fogHoursMax] = this.calcStats(fogHoursValues);
        const [rainMean, rainMin, rainMax] = this.calcStats(rainValues);
        const [snowMean, snowMin, snowMax] = this.calcStats(snowValues);

        result.days.push({
          date: timeArr[i],
          tempMaxMean, tempMaxMin, tempMaxMax,
          tempMinMean, tempMinMin, tempMinMax,
          precipMean, precipMin, precipMax,
          rainMean, rainMin, rainMax,
          snowMean, snowMin, snowMax,
          sunshineMean, sunshineMin, sunshineMax,
          windSpeedMean, windSpeedMin, windSpeedMax,
          windGustsMean, windGustsMin, windGustsMax,
          windDirDominant: this.circularMean(windDirValues),
          dewPointMaxMean, dewPointMaxMin, dewPointMaxMax,
          dewPointMinMean, dewPointMinMin, dewPointMinMax,
          fogHoursMean, fogHoursMin, fogHoursMax,
          precipProb: this.calculatePrecipProbability(daily, i),
          memberCount: tempMaxValues.length,
        });
      }

      // Calculate hourlyMean data for hourly ensemble view
      result.hourlyMean = this.aggregateEnsembleHourlyMean(hourly);
      result.plume = this.buildEnsemblePlume(hourly, data.utc_offset_seconds);

      // Store in cache
      this.setGenericCache(cacheKey, result);

      return result;
    } catch (error) {
      console.error('Ensemble request failed:', error);
      return null;
    }
  }

  /**
   * Fetch ensemble data for multiple models with throttling
   * Direct Open-Meteo calls from client (user's IP) to avoid server-side rate limits
   */
  static async fetchEnsembleCompare(
    lat: number,
    lon: number,
    models: string[],
    options?: { days?: number }
  ): Promise<EnsembleData[]> {
    try {
      const days = options?.days || 14;
      const results = await Promise.all(
        models.map(async (model) => {
          try {
            const cacheKey = this.ensembleCacheKey(lat, lon, model, Math.max(days, ENSEMBLE_FETCH_DAYS));
            const cached = this.getGenericCache<EnsembleData>(cacheKey, this.ENSEMBLE_CACHE_TTL);
            if (cached) return trimEnsembleData(cached, days);
            // If the request is already running (e.g. from a view), do not put it into the throttle queue again
            if (this._ensembleInFlight.has(cacheKey)) return await this.fetchEnsembleData(lat, lon, model, { days });
            return await ensembleApiThrottler.throttle(() => this.fetchEnsembleData(lat, lon, model, { days }));
          } catch {
            return null;
          }
        }),
      );
      return results.filter((r): r is EnsembleData => r != null);
    } catch (error) {
      console.error('Ensemble compare request failed:', error);
      return [];
    }
  }

  // Cache TTL for consensus data (same as ensemble)
  private static readonly CONSENSUS_CACHE_TTL = 10 * 60 * 1000; // 10 minutes
  private static readonly _consensusInFlight = new Map<string, Promise<ConsensusData>>();
  private static readonly _consensusRawMemory = new Map<string, { data: ConsensusRawInputs; loadedAt: number }>();
  private static readonly _consensusRawInFlight = new Map<string, Promise<ConsensusRawInputs>>();

  /** Set localStorage `weatherConsensusDebug=1` then reload to log per-model consensus inputs. */
  private static isConsensusDebugEnabled(): boolean {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    try {
      return window.localStorage.getItem('weatherConsensusDebug') === '1';
    } catch {
      return false;
    }
  }

  /** Terrain type and default inter-model weights for a location (no API call). */
  static getConsensusDefaults(
    lat: number,
    lon: number,
    elevation?: number,
  ): { terrainType: ConsensusTerrainType; weights: ConsensusModelWeights } {
    const terrainType = getTerrainType(lat, lon, elevation);
    return {
      terrainType,
      weights: cloneConsensusModelWeights(getModelWeights(lat, lon, elevation)),
    };
  }

  /**
   * Temporal dampening for temperature / sunshine / wind confidence.
   * Slightly lower asymptotic floor than legacy 0.6 and extra pull-down from day 7 (week 2).
   */
  private static consensusTemporalFactorGeneral(dayIdx: number): number {
    const min = 0.5;
    const lambda = 0.085;
    let f = min + (1 - min) * Math.exp(-lambda * dayIdx);
    if (dayIdx >= 7) {
      const t = Math.min(1, (dayIdx - 6) / 8);
      f *= 1 - 0.14 * t;
    }
    return f;
  }

  /**
   * Temporal dampening for precipitation: steeper decay (mm forecasts degrade faster in week 2).
   */
  private static consensusTemporalFactorPrecip(dayIdx: number): number {
    const min = 0.42;
    const lambda = 0.115;
    let f = min + (1 - min) * Math.exp(-lambda * dayIdx);
    if (dayIdx >= 7) {
      const t = Math.min(1, (dayIdx - 6) / 8);
      f *= 1 - 0.2 * t;
    }
    return f;
  }

  /**
   * Fetch consensus data from multiple models (Auto, ECMWF, GFS) with both Ensemble and Control runs
   * Uses throttled API calls to avoid rate limits
   * Models are weighted: Auto 50%, ECMWF 35%, GFS 15% (normal) or Auto 80%, ECMWF 20%, GFS 0% (complex terrain)
   * Optional modelWeights override terrain defaults (user custom weights).
   * @returns ConsensusData with averaged values and confidence scores
   */
  static async fetchConsensusData(
    lat: number,
    lon: number,
    options?: FetchConsensusOptions
  ): Promise<ConsensusData> {
    const days = options?.days || 14;
    const weightKey = consensusWeightCacheKey(options?.modelWeights, options?.weightSegments);
    const cacheKey = `consensus_${lat.toFixed(2)}_${lon.toFixed(2)}_${days}_${weightKey}`;

    // Check cache first (unless force refresh)
    if (!options?.force) {
      const cached = this.getGenericCache<ConsensusData>(cacheKey, this.CONSENSUS_CACHE_TTL);
      if (cached) return cached;
    }

    // Deduplicate concurrent in-flight requests (e.g. DailyForecast + DailyTemperatureChart mounting simultaneously)
    if (!options?.force && this._consensusInFlight.has(cacheKey)) {
      return this._consensusInFlight.get(cacheKey)!;
    }

    const inflightPromise = this._fetchConsensusDataImpl(lat, lon, options, cacheKey);
    this._consensusInFlight.set(cacheKey, inflightPromise);
    inflightPromise.finally(() => this._consensusInFlight.delete(cacheKey));
    return inflightPromise;
  }

  private static consensusRawCacheKey(lat: number, lon: number, days: number): string {
    return `consensus_raw_${lat.toFixed(2)}_${lon.toFixed(2)}_${days}`;
  }

  private static async loadConsensusRawInputs(
    lat: number,
    lon: number,
    days: number,
    force?: boolean,
  ): Promise<ConsensusRawInputs> {
    const key = this.consensusRawCacheKey(lat, lon, days);
    if (!force) {
      const mem = this._consensusRawMemory.get(key);
      if (mem && Date.now() - mem.loadedAt < this.CONSENSUS_CACHE_TTL) {
        return mem.data;
      }
      const inflight = this._consensusRawInFlight.get(key);
      if (inflight) return inflight;
    }

    const promise = this._fetchConsensusRawInputs(lat, lon, days);
    this._consensusRawInFlight.set(key, promise);
    try {
      const data = await promise;
      this._consensusRawMemory.set(key, { data, loadedAt: Date.now() });
      return data;
    } finally {
      this._consensusRawInFlight.delete(key);
    }
  }

  private static async _fetchConsensusRawInputs(
    lat: number,
    lon: number,
    days: number,
  ): Promise<ConsensusRawInputs> {
    const modelsToFetch = ['best_match', 'ecmwf_ifs', 'gfs_seamless'];
    const allEnsembleData: EnsembleData[] = [];
    const allControlData: { model: string; data: WeatherData }[] = [];
    const successfulModels: string[] = [];

    const ensembleResults = await this.fetchEnsembleCompare(lat, lon, modelsToFetch, { days });
    for (const result of ensembleResults) {
      if (result && result.supported && result.days?.length > 0) {
        allEnsembleData.push(result);
        if (!successfulModels.includes(result.model)) {
          successfulModels.push(result.model);
        }
      }
    }

    const controlResults = await Promise.all(
      modelsToFetch.map(async (model) => {
        const cached = this.getFromSessionCache(lat, lon, model);
        if (cached) return { status: 'fulfilled' as const, value: cached };
        try {
          const value = await ensembleApiThrottler.throttle(() =>
            this.fetchWeatherData(lat, lon, undefined, { model, includeAirQuality: false }),
          );
          return { status: 'fulfilled' as const, value };
        } catch (reason) {
          return { status: 'rejected' as const, reason };
        }
      }),
    );
    for (let i = 0; i < controlResults.length; i++) {
      const result = controlResults[i];
      const model = modelsToFetch[i];
      if (result.status === 'fulfilled' && result.value) {
        allControlData.push({ model, data: result.value });
        if (!successfulModels.includes(model)) {
          successfulModels.push(model);
        }
      }
    }

    return {
      ensemble: allEnsembleData,
      control: allControlData,
      successfulModels,
    };
  }

  /**
   * Hourly values from the consensus for `consensus` (see weather/consensusHourly.ts): the same
   * raw data and weights as the daily values, aligned to high, low and precipitation.
   * After `fetchConsensusData` the raw data is already in memory. Null without a main run.
   */
  static async fetchConsensusHourly(
    base: WeatherData,
    consensus: ConsensusData,
    days: number = 14,
  ): Promise<WeatherData | null> {
    const { latitude, longitude } = base.location;
    const raw = await this.loadConsensusRawInputs(latitude, longitude, days);
    return buildConsensusHourly({ base, controls: raw.control, ensembles: raw.ensemble, consensus });
  }

  private static async _fetchConsensusDataImpl(
    lat: number,
    lon: number,
    options: FetchConsensusOptions | undefined,
    cacheKey: string
  ): Promise<ConsensusData> {
    const days = options?.days || 14;

    // Sunshine hours come from the sun mix (satellite + calibrated models):
    // ICON, ECMWF and GFS on their own count far too much sun.
    // If the backend is still asleep, the consensus waits for it: without the calibration it would stay cached
    // for ten minutes.
    const sunshinePromise = afterBackendWake(() => fetchSunshine(lat, lon));
    // Calibration against the nearest station: compensates for the most recently measured deviation.
    const calibrationPromise = fetchCalibration(lat, lon);
    const raw = await this.loadConsensusRawInputs(lat, lon, days, options?.force);
    const mixSunshine = sunshineHoursByDate(await sunshinePromise);
    const calibration = await calibrationPromise;
    const allEnsembleData = raw.ensemble;
    const allControlData = raw.control;
    const successfulModels = [...raw.successfulModels];

    // Get elevation from first control data for terrain detection
    const elevation = allControlData[0]?.data.location?.elevation;
    
    // Get terrain type and model weights based on location (optional user override)
    const terrainType = getTerrainType(lat, lon, elevation);
    const terrainWeights = cloneConsensusModelWeights(getModelWeights(lat, lon, elevation));
    const customSegments: ConsensusWeightSegmentFractions[] = options?.weightSegments?.length
      ? options.weightSegments.map((s) => ({
          from: s.from,
          to: s.to,
          weights: cloneConsensusModelWeights(s.weights),
        }))
      : options?.modelWeights
        ? [{ from: 1, to: 14, weights: cloneConsensusModelWeights(options.modelWeights) }]
        : [];
    const weightSource: ConsensusWeightSource = customSegments.length > 0 ? 'custom' : 'standard';
    const isComplexTerrainLocation = terrainType === 'complex';

    // Fewer than three successful model legs → less inter-model information; cap confidence
    const numConsensusModelSlots = Math.min(allEnsembleData.length, allControlData.length);
    const incompleteConsensusFactor =
      numConsensusModelSlots >= 3 ? 1
        : numConsensusModelSlots === 2 ? 0.88
        : 0.72;

    // Build consensus days
    const consensusDays: ConsensusDayData[] = [];
    const numDays = Math.min(days, Math.max(
      ...allEnsembleData.map(e => e.days?.length || 0),
      ...allControlData.map(c => c.data.daily?.time?.length || 0)
    ));

    // Type for separating ensemble vs control values per model
    type RunValues = {
      tempMax: number | null;
      tempMin: number | null;
      precip: number | null;
      rain: number | null;
      snow: number | null;
      sunshine: number | null;
      windSpeed: number | null;
      windGusts: number | null;
      windDir: number | null;
      precipProb: number | null;
      dewMax: number | null;
      dewMin: number | null;
      fogHours: number | null;
      thunderstormRisk: number | null;
      uvIndex: number | null;
    };

    // Store ensemble spread (min/max from ensemble members) per model
    type EnsembleSpread = {
      tempMaxSpread: number | null; // tempMaxMax - tempMaxMin within ensemble
      tempMinSpread: number | null;
      precipSpread: number | null;
    };

    type ModelData = {
      ensemble: RunValues;
      control: RunValues;
      ensembleSpread: EnsembleSpread;
    };

    const createEmptyRunValues = (): RunValues => ({
      tempMax: null, tempMin: null, precip: null, rain: null, snow: null,
      sunshine: null, windSpeed: null, windGusts: null, windDir: null, precipProb: null,
      dewMax: null, dewMin: null, fogHours: null, thunderstormRisk: null, uvIndex: null,
    });

    const createEmptyEnsembleSpread = (): EnsembleSpread => ({
      tempMaxSpread: null, tempMinSpread: null, precipSpread: null,
    });

    const createEmptyModelData = (): ModelData => ({
      ensemble: createEmptyRunValues(),
      control: createEmptyRunValues(),
      ensembleSpread: createEmptyEnsembleSpread(),
    });

    for (let dayIdx = 0; dayIdx < numDays; dayIdx++) {
      const daySeg = findSegmentForDay(customSegments, dayIdx + 1);
      const dayWeightSource: ConsensusWeightSource = daySeg ? 'custom' : 'standard';
      const weights: ConsensusModelWeights = daySeg
        ? cloneConsensusModelWeights(daySeg.weights)
        : terrainWeights;
      // Group values by model AND by run type (ensemble vs control)
      const dataByModel: Record<string, ModelData> = {
        best_match: createEmptyModelData(),
        ecmwf_ifs: createEmptyModelData(),
        gfs_seamless: createEmptyModelData(),
      };
      const sourcesForDay: string[] = [];
      let dateStr = '';

      // From ensemble data - store separately
      for (const ens of allEnsembleData) {
        const day = ens.days?.[dayIdx];
        if (!day) continue;
        if (!dateStr) dateStr = day.date;
        
        const modelKey = ens.model;
        if (!dataByModel[modelKey]) continue;
        sourcesForDay.push(`${modelKey}_ens`);
        
        const ev = dataByModel[modelKey].ensemble;
        if (typeof day.tempMaxMean === 'number' && !Number.isNaN(day.tempMaxMean)) ev.tempMax = day.tempMaxMean;
        if (typeof day.tempMinMean === 'number' && !Number.isNaN(day.tempMinMean)) ev.tempMin = day.tempMinMean;
        if (typeof day.precipMean === 'number' && !Number.isNaN(day.precipMean)) ev.precip = day.precipMean;
        if (typeof day.rainMean === 'number' && !Number.isNaN(day.rainMean)) ev.rain = day.rainMean;
        if (typeof day.snowMean === 'number' && !Number.isNaN(day.snowMean)) ev.snow = day.snowMean;
        if (typeof day.sunshineMean === 'number' && !Number.isNaN(day.sunshineMean)) ev.sunshine = day.sunshineMean;
        if (typeof day.windSpeedMean === 'number' && !Number.isNaN(day.windSpeedMean)) ev.windSpeed = day.windSpeedMean;
        if (typeof day.windGustsMean === 'number' && !Number.isNaN(day.windGustsMean)) ev.windGusts = day.windGustsMean;
        if (typeof day.windDirDominant === 'number' && !Number.isNaN(day.windDirDominant)) ev.windDir = day.windDirDominant;
        if (typeof day.precipProb === 'number' && !Number.isNaN(day.precipProb)) ev.precipProb = day.precipProb;
        if (typeof day.dewPointMaxMean === 'number' && !Number.isNaN(day.dewPointMaxMean)) ev.dewMax = day.dewPointMaxMean;
        if (typeof day.dewPointMinMean === 'number' && !Number.isNaN(day.dewPointMinMean)) ev.dewMin = day.dewPointMinMean;
        if (typeof day.fogHoursMean === 'number' && !Number.isNaN(day.fogHoursMean)) ev.fogHours = day.fogHoursMean;
        
        // Extract ensemble spread (uncertainty within ensemble members)
        const es = dataByModel[modelKey].ensembleSpread;
        if (
          typeof day.tempMaxMax === 'number' &&
          typeof day.tempMaxMin === 'number' &&
          !Number.isNaN(day.tempMaxMax) &&
          !Number.isNaN(day.tempMaxMin)
        ) {
          es.tempMaxSpread = day.tempMaxMax - day.tempMaxMin;
        }
        if (
          typeof day.tempMinMax === 'number' &&
          typeof day.tempMinMin === 'number' &&
          !Number.isNaN(day.tempMinMax) &&
          !Number.isNaN(day.tempMinMin)
        ) {
          es.tempMinSpread = day.tempMinMax - day.tempMinMin;
        }
        if (
          typeof day.precipMax === 'number' &&
          typeof day.precipMin === 'number' &&
          !Number.isNaN(day.precipMax) &&
          !Number.isNaN(day.precipMin)
        ) {
          es.precipSpread = day.precipMax - day.precipMin;
        }
      }

      // From control run data - store separately
      for (const { model: modelKey, data: ctrl } of allControlData) {
        if (!ctrl.daily?.time?.[dayIdx] || !dataByModel[modelKey]) continue;
        
        const dailyTime = ctrl.daily.time[dayIdx];
        if (!dateStr) {
          dateStr = ctrl.daily.dateKey?.[dayIdx] ?? getDateKeyInTimezone(dailyTime, ctrl.location.timezone);
        }
        sourcesForDay.push(`${modelKey}_ctrl`);
        
        const cv = dataByModel[modelKey].control;
        const tempMax = ctrl.daily.temperatureMax?.[dayIdx];
        const tempMin = ctrl.daily.temperatureMin?.[dayIdx];
        const precip = ctrl.daily.precipitationSum?.[dayIdx];
        const rain = (ctrl.daily.rainSum?.[dayIdx] || 0) + (ctrl.daily.showersSum?.[dayIdx] || 0);
        const snow = ctrl.daily.snowfallSum?.[dayIdx];
        const sunshineSeconds = ctrl.daily.sunshineDuration?.[dayIdx];
        const windSpeed = ctrl.daily.windSpeedMax?.[dayIdx];
        const windGusts = ctrl.daily.windGustsMax?.[dayIdx];
        const windDir = ctrl.daily.windDirectionDominant?.[dayIdx];
        const precipProb = ctrl.daily.precipitationProbabilityMax?.[dayIdx];
        const dewMax = ctrl.daily.dewPointMax?.[dayIdx];
        const dewMin = ctrl.daily.dewPointMin?.[dayIdx];

        if (typeof tempMax === 'number' && !Number.isNaN(tempMax)) cv.tempMax = tempMax;
        if (typeof tempMin === 'number' && !Number.isNaN(tempMin)) cv.tempMin = tempMin;
        if (typeof precip === 'number' && !Number.isNaN(precip)) cv.precip = precip;
        if (typeof rain === 'number' && !Number.isNaN(rain)) cv.rain = rain;
        if (typeof snow === 'number' && !Number.isNaN(snow)) cv.snow = snow;
        if (typeof sunshineSeconds === 'number' && !Number.isNaN(sunshineSeconds)) {
          cv.sunshine = sunshineSeconds / 3600;
        }
        if (typeof windSpeed === 'number' && !Number.isNaN(windSpeed)) cv.windSpeed = windSpeed;
        if (typeof windGusts === 'number' && !Number.isNaN(windGusts)) cv.windGusts = windGusts;
        if (typeof windDir === 'number' && !Number.isNaN(windDir)) cv.windDir = windDir;
        if (typeof precipProb === 'number' && !Number.isNaN(precipProb)) cv.precipProb = precipProb;
        if (typeof dewMax === 'number' && !Number.isNaN(dewMax)) cv.dewMax = dewMax;
        if (typeof dewMin === 'number' && !Number.isNaN(dewMin)) cv.dewMin = dewMin;
        
        // UV Index from daily data
        const uvIndex = ctrl.daily.uvIndexMax?.[dayIdx];
        if (typeof uvIndex === 'number' && !Number.isNaN(uvIndex)) cv.uvIndex = uvIndex;

        // Calculate max thunderstorm probability for this day from hourly data
        const dayRange = getDailyDayRange(ctrl, dayIdx);
        if (ctrl.hourly?.thunderstormProbability && ctrl.hourly?.time && dayRange) {
          const { start: dayStart, end: dayEnd } = dayRange;

          let maxThunder = 0;
          for (let h = 0; h < ctrl.hourly.time.length; h++) {
            const t = ctrl.hourly.time[h];
            if (t >= dayStart && t <= dayEnd) {
              const tp = ctrl.hourly.thunderstormProbability[h];
              if (typeof tp === 'number' && !Number.isNaN(tp) && tp > maxThunder) {
                maxThunder = tp;
              }
            }
          }
          if (maxThunder > 0) {
            cv.thunderstormRisk = maxThunder;
          }
        }
      }

      if (this.isConsensusDebugEnabled()) {
        const snapshot = (['best_match', 'ecmwf_ifs', 'gfs_seamless'] as const).map((mk) => {
          const md = dataByModel[mk];
          return {
            dayIdx,
            date: dateStr,
            model: mk,
            weight: weights[mk] ?? 0,
            ensTmax: md?.ensemble.tempMax,
            ensTmin: md?.ensemble.tempMin,
            ctrlTmax: md?.control.tempMax,
            ctrlTmin: md?.control.tempMin,
          };
        });
        console.table(snapshot);
      }

      // Helper functions
      const spread = (arr: number[]) => arr.length > 1 ? Math.max(...arr) - Math.min(...arr) : 0;

      // Get model's combined average (ensemble + control)
      // Weighting depends on terrain type and forecast day:
      // - complex:  80/20 (days 0-2) → 60/40 (days 3+) - Hauptlauf dominant
      // - coastal:  65/35 (days 0-2) → 50/50 (days 3+) - Hauptlauf slightly preferred
      // - tropical: 50/50 (days 0-2) → 40/60 (days 3+) - Ensemble becomes dominant
      // - normal:   50/50 (all days) - balanced
      const finiteNum = (v: number | null | undefined): v is number =>
        v !== null && v !== undefined && typeof v === 'number' && Number.isFinite(v);

      const getModelAvg = (modelKey: string, field: keyof RunValues): number | null => {
        const data = dataByModel[modelKey];
        if (!data) return null;
        const ensVal = data.ensemble[field];
        const ctrlVal = data.control[field];
        if (finiteNum(ensVal) && finiteNum(ctrlVal)) {
          // Get run weights based on terrain type
          let runWeights: { shortRange: { controlWeight: number; ensembleWeight: number; maxDay: number }; longRange: { controlWeight: number; ensembleWeight: number } } | null = null;
          
          switch (terrainType) {
            case 'complex':
              runWeights = COMPLEX_TERRAIN_RUN_WEIGHTS;
              break;
            case 'coastal':
              runWeights = COASTAL_RUN_WEIGHTS;
              break;
            case 'tropical':
              runWeights = TROPICAL_RUN_WEIGHTS;
              break;
            default:
              // Normal terrain: 50/50 for all days
              return (ensVal + ctrlVal) / 2;
          }
          
          const isShortRange = dayIdx <= runWeights.shortRange.maxDay;
          const ctrlWeight = isShortRange ? runWeights.shortRange.controlWeight : runWeights.longRange.controlWeight;
          const ensWeight = isShortRange ? runWeights.shortRange.ensembleWeight : runWeights.longRange.ensembleWeight;
          return ctrlVal * ctrlWeight + ensVal * ensWeight;
        }
        if (finiteNum(ensVal)) return ensVal;
        if (finiteNum(ctrlVal)) return ctrlVal;
        return null;
      };

      // Weighted average across models
      // Each model's value = average of its ensemble and control run
      const weightedAvg = (field: keyof RunValues): number => {
        let weightedSum = 0;
        let totalWeight = 0;

        for (const modelKey of Object.keys(dataByModel)) {
          const modelWeight = weights[modelKey as keyof ConsensusModelWeights] ?? 0;
          if (modelWeight === 0) continue;
          
          const modelAvg = getModelAvg(modelKey, field);
          if (modelAvg !== null) {
            weightedSum += modelAvg * modelWeight;
            totalWeight += modelWeight;
          }
        }

        return totalWeight > 0 ? weightedSum / totalWeight : 0;
      };

      // Weighted circular mean for wind direction
      const weightedCircularMean = (): number => {
        let sinSum = 0, cosSum = 0, totalWeight = 0;

        for (const modelKey of Object.keys(dataByModel)) {
          const modelWeight = weights[modelKey as keyof ConsensusModelWeights] ?? 0;
          if (modelWeight === 0) continue;
          
          const modelAvg = getModelAvg(modelKey, 'windDir');
          if (modelAvg === null) continue;
          
          const rad = modelAvg * Math.PI / 180;
          sinSum += Math.sin(rad) * modelWeight;
          cosSum += Math.cos(rad) * modelWeight;
          totalWeight += modelWeight;
        }

        if (totalWeight === 0) return 0;
        let result = Math.atan2(sinSum / totalWeight, cosSum / totalWeight) * 180 / Math.PI;
        if (result < 0) result += 360;
        return result;
      };

      // Collect all values (unweighted) for spread calculation - includes all 6 data points
      const allTempMax: number[] = [], allTempMin: number[] = [], allPrecip: number[] = [];
      const allSunshine: number[] = [], allWindSpeed: number[] = [];
      for (const md of Object.values(dataByModel)) {
        if (md.ensemble.tempMax !== null) allTempMax.push(md.ensemble.tempMax);
        if (md.control.tempMax !== null) allTempMax.push(md.control.tempMax);
        if (md.ensemble.tempMin !== null) allTempMin.push(md.ensemble.tempMin);
        if (md.control.tempMin !== null) allTempMin.push(md.control.tempMin);
        if (md.ensemble.precip !== null) allPrecip.push(md.ensemble.precip);
        if (md.control.precip !== null) allPrecip.push(md.control.precip);
        if (md.ensemble.sunshine !== null) allSunshine.push(md.ensemble.sunshine);
        if (md.control.sunshine !== null) allSunshine.push(md.control.sunshine);
        if (md.ensemble.windSpeed !== null) allWindSpeed.push(md.ensemble.windSpeed);
        if (md.control.windSpeed !== null) allWindSpeed.push(md.control.windSpeed);
      }

      const tempMaxSpread = spread(allTempMax);
      const tempMinSpread = spread(allTempMin);
      const precipSpread = spread(allPrecip);
      const sunshineSpread = spread(allSunshine);
      const windSpeedSpread = spread(allWindSpeed);

      // Calculate confidence scores based on THREE factors:
      // 1. Inter-model deviation: How much do models differ from each other? (weighted by model importance)
      // 2. Intra-model deviation: How much do ensemble vs control differ within each model?
      // 3. Ensemble spread: How much do ensemble members differ within each model? (uncertainty within ensemble)
      // All factors reduce confidence when they are high.
      const calcConfidence = (
        field: keyof RunValues,
        interLow: number, interHigh: number,
        intraLow: number, intraHigh: number,
        ensSpreadField?: 'tempMaxSpread' | 'tempMinSpread' | 'precipSpread',
        ensSpreadLow?: number, ensSpreadHigh?: number
      ): number => {
        const weightedMean = weightedAvg(field);
        let interDeviationSum = 0;
        let intraDeviationSum = 0;
        let ensembleSpreadSum = 0;
        let totalWeight = 0;
        let intraCount = 0;
        let ensSpreadCount = 0;

        // Get ensemble weight for this day based on terrain type (determines how much intra-deviation matters)
        // Scale intra-deviation impact by ensemble weight: 50/50 = 1.0, 80/20 = 0.4, 40/60 = 1.2
        let ensembleInfluenceFactor = 1.0; // default: full influence (50/50 split)
        let runWeights: { shortRange: { controlWeight: number; ensembleWeight: number; maxDay: number }; longRange: { controlWeight: number; ensembleWeight: number } } | null = null;
        
        switch (terrainType) {
          case 'complex':
            runWeights = COMPLEX_TERRAIN_RUN_WEIGHTS;
            break;
          case 'coastal':
            runWeights = COASTAL_RUN_WEIGHTS;
            break;
          case 'tropical':
            runWeights = TROPICAL_RUN_WEIGHTS;
            break;
        }
        
        if (runWeights) {
          const isShortRange = dayIdx <= runWeights.shortRange.maxDay;
          const ensWeight = isShortRange ? runWeights.shortRange.ensembleWeight : runWeights.longRange.ensembleWeight;
          ensembleInfluenceFactor = ensWeight * 2; // normalize so 50/50 = 1.0
        }

        for (const modelKey of Object.keys(dataByModel)) {
          const modelWeight = weights[modelKey as keyof ConsensusModelWeights] ?? 0;
          if (modelWeight === 0) continue;
          
          const data = dataByModel[modelKey];
          const ensVal = data.ensemble[field];
          const ctrlVal = data.control[field];
          const modelAvg = getModelAvg(modelKey, field);
          
          if (modelAvg === null) continue;
          
          // Inter-model deviation: distance from this model's average to the weighted consensus
          const interDeviation = Math.abs(modelAvg - weightedMean);
          interDeviationSum += interDeviation * modelWeight;
          totalWeight += modelWeight;
          
          // Intra-model deviation: distance between ensemble and control within this model
          // Scaled by ensemble influence factor for complex terrain
          if (ensVal !== null && ctrlVal !== null) {
            const intraDeviation = Math.abs(ensVal - ctrlVal) * ensembleInfluenceFactor;
            intraDeviationSum += intraDeviation * modelWeight;
            intraCount++;
          }

          // Ensemble spread: how much do ensemble members disagree within each model?
          if (ensSpreadField && data.ensembleSpread[ensSpreadField] !== null) {
            ensembleSpreadSum += (data.ensembleSpread[ensSpreadField] as number) * modelWeight;
            ensSpreadCount++;
          }
        }

        // Calculate inter-model confidence (how much models agree with each other)
        const avgInterDeviation = totalWeight > 0 ? interDeviationSum / totalWeight : 0;
        let interConfidence: number;
        if (avgInterDeviation <= interLow) interConfidence = 100;
        else if (avgInterDeviation >= interHigh) interConfidence = 0;
        else interConfidence = 100 * (1 - (avgInterDeviation - interLow) / (interHigh - interLow));

        // Calculate intra-model confidence (how much ensemble agrees with control per model)
        let intraConfidence = 100;
        if (intraCount > 0) {
          const avgIntraDeviation = intraDeviationSum / totalWeight;
          if (avgIntraDeviation <= intraLow) intraConfidence = 100;
          else if (avgIntraDeviation >= intraHigh) intraConfidence = 0;
          else intraConfidence = 100 * (1 - (avgIntraDeviation - intraLow) / (intraHigh - intraLow));
        }

        // Calculate ensemble spread confidence (how much ensemble members agree within each model)
        let ensSpreadConfidence = 100;
        if (ensSpreadCount > 0 && ensSpreadLow !== undefined && ensSpreadHigh !== undefined) {
          const avgEnsSpread = ensembleSpreadSum / totalWeight;
          if (avgEnsSpread <= ensSpreadLow) ensSpreadConfidence = 100;
          else if (avgEnsSpread >= ensSpreadHigh) ensSpreadConfidence = 0;
          else ensSpreadConfidence = 100 * (1 - (avgEnsSpread - ensSpreadLow) / (ensSpreadHigh - ensSpreadLow));
        }

        // Combined confidence: all three factors matter
        // Inter-model agreement: 50% weight (do models agree with each other?)
        // Intra-model agreement: 30% weight (do ensemble and control agree within each model?)
        // Ensemble spread: 20% weight (do ensemble members agree within each model?)
        return Math.round(interConfidence * 0.5 + intraConfidence * 0.3 + ensSpreadConfidence * 0.2);
      };

      // Thresholds: (interLow, interHigh, intraLow, intraHigh, ensSpreadField, ensSpreadLow, ensSpreadHigh)
      // Temperature: inter 0.5-4°C, intra 0.3-2.5°C, ensemble spread 1-6°C
      const tempConfidence = Math.min(
        calcConfidence('tempMax', 0.5, 4, 0.3, 2.5, 'tempMaxSpread', 1, 6),
        calcConfidence('tempMin', 0.5, 4, 0.3, 2.5, 'tempMinSpread', 1, 6)
      );
      // Precipitation: inter 0.5-8mm, intra 0.3-5mm, ensemble spread 2-15mm
      const precipConfidence = calcConfidence('precip', 0.5, 8, 0.3, 5, 'precipSpread', 2, 15);
      // Sunshine: inter 0.5-3h, intra 0.3-2h
      const sunshineConfidence = calcConfidence('sunshine', 0.5, 3, 0.3, 2);
      // Wind: inter 2.5-12 km/h, intra 2-8 km/h
      const windConfidence = calcConfidence('windSpeed', 2.5, 12, 2, 8);

      // Per-metric dampening: separate temporal curves for precip vs temp/sun/wind; terrain + incomplete models
      const COMPLEX_TERRAIN_FACTOR = 0.85;
      const terrainFactor = isComplexTerrainLocation ? COMPLEX_TERRAIN_FACTOR : 1.0;
      const baseMeta = terrainFactor * incompleteConsensusFactor;
      const tfGeneral = this.consensusTemporalFactorGeneral(dayIdx) * baseMeta;
      const tfPrecip = this.consensusTemporalFactorPrecip(dayIdx) * baseMeta;

      const overallConfidence = Math.round(
        tempConfidence * 0.35 * tfGeneral +
        precipConfidence * 0.30 * tfPrecip +
        sunshineConfidence * 0.20 * tfGeneral +
        windConfidence * 0.15 * tfGeneral
      );

      const adjustedTempConfidence = Math.round(tempConfidence * tfGeneral);
      const adjustedPrecipConfidence = Math.round(precipConfidence * tfPrecip);
      const adjustedSunshineConfidence = Math.round(sunshineConfidence * tfGeneral);
      const adjustedWindConfidence = Math.round(windConfidence * tfGeneral);

      // Get max thunderstorm risk across all models (both ensemble and control)
      const allThunderRisk: number[] = [];
      const allUvIndex: number[] = [];
      for (const md of Object.values(dataByModel)) {
        if (md.ensemble.thunderstormRisk !== null) allThunderRisk.push(md.ensemble.thunderstormRisk);
        if (md.control.thunderstormRisk !== null) allThunderRisk.push(md.control.thunderstormRisk);
        if (md.control.uvIndex !== null) allUvIndex.push(md.control.uvIndex);
      }

      // Calculate average ensemble spread across models (intra-ensemble uncertainty)
      const ensembleTempSpreads: number[] = [];
      const ensemblePrecipSpreads: number[] = [];
      for (const md of Object.values(dataByModel)) {
        if (md.ensembleSpread.tempMaxSpread !== null) ensembleTempSpreads.push(md.ensembleSpread.tempMaxSpread);
        if (md.ensembleSpread.tempMinSpread !== null) ensembleTempSpreads.push(md.ensembleSpread.tempMinSpread);
        if (md.ensembleSpread.precipSpread !== null) ensemblePrecipSpreads.push(md.ensembleSpread.precipSpread);
      }
      const avgEnsembleTempSpread = ensembleTempSpreads.length > 0
        ? ensembleTempSpreads.reduce((a, b) => a + b, 0) / ensembleTempSpreads.length
        : 0;
      const avgEnsemblePrecipSpread = ensemblePrecipSpreads.length > 0
        ? ensemblePrecipSpreads.reduce((a, b) => a + b, 0) / ensemblePrecipSpreads.length
        : 0;

      // Custom weights stay untouched; the correction has only been verified for the default mix.
      const corrected = correctTemperatures(
        weightedAvg('tempMax'),
        weightedAvg('tempMin'),
        dayWeightSource === 'standard' ? calibrationForDay(calibration, dayIdx + 1) : null,
      );

      consensusDays.push({
        date: dateStr,
        tempMax: Math.round(corrected.tempMax * 10) / 10,
        tempMin: Math.round(corrected.tempMin * 10) / 10,
        precipSum: Math.round(weightedAvg('precip') * 10) / 10,
        rainSum: Math.round(weightedAvg('rain') * 10) / 10,
        snowSum: Math.round(weightedAvg('snow') * 10) / 10,
        sunshineHours: Math.round((mixSunshine.get(dateStr) ?? weightedAvg('sunshine')) * 10) / 10,
        windSpeed: Math.round(weightedAvg('windSpeed')),
        windGusts: Math.round(weightedAvg('windGusts')),
        windDir: Math.round(weightedCircularMean()),
        precipProb: Math.round(weightedAvg('precipProb')),
        dewPointMax: Math.round(weightedAvg('dewMax') * 10) / 10,
        dewPointMin: Math.round(weightedAvg('dewMin') * 10) / 10,
        fogHours: Math.round(weightedAvg('fogHours') * 10) / 10,
        thunderstormRisk: Math.round(allThunderRisk.length > 0 ? Math.max(...allThunderRisk) : 0),
        uvIndexMax: Math.round((allUvIndex.length > 0 ? Math.max(...allUvIndex) : 0) * 10) / 10,
        tempMaxSpread: Math.round(tempMaxSpread * 10) / 10,
        tempMinSpread: Math.round(tempMinSpread * 10) / 10,
        precipSpread: Math.round(precipSpread * 10) / 10,
        sunshineSpread: Math.round(sunshineSpread * 10) / 10,
        windSpeedSpread: Math.round(windSpeedSpread),
        ensembleTempSpread: Math.round(avgEnsembleTempSpread * 10) / 10,
        ensemblePrecipSpread: Math.round(avgEnsemblePrecipSpread * 10) / 10,
        confidence: {
          overall: overallConfidence,
          temperature: adjustedTempConfidence,
          precipitation: adjustedPrecipConfidence,
          sunshine: adjustedSunshineConfidence,
          wind: adjustedWindConfidence,
        },
        terrainType: terrainType,
        weightSource: dayWeightSource,
        weights,
        modelCount: sourcesForDay.length,
        sourceModels: [...new Set(sourcesForDay)],
      });
    }

    const result: ConsensusData = {
      days: consensusDays,
      modelsUsed: successfulModels,
      loadedAt: Date.now(),
      isComplete: allEnsembleData.length >= 3 && allControlData.length >= 3,
      weightSource,
      weights: terrainWeights,
      terrainType,
    };

    // Cache the result – without the Sonnen-Mix only the raw inputs stay cached, so the next
    // call retries the mix instead of showing the models' too sunny hours for ten minutes.
    if (mixSunshine.size > 0) this.setGenericCache(cacheKey, result);

    return result;
  }

  // ============================================================================
  // Static wrapper methods - delegate to modular weather system
  // ============================================================================

  static getWeatherIcon(params: WeatherIconParams): string {
    return _getWeatherIcon(params);
  }

  static getWeatherIconPng(params: WeatherIconParams): string {
    return _getWeatherIconPng(params);
  }

  static getWeatherDescription(params: WeatherIconParams): string {
    return _getWeatherDescription(params);
  }

  static getFogInfo(visibility: number | null | undefined, weatherCode?: number | null) {
    return _getFogInfo(visibility, weatherCode);
  }

  static getWindPhrase(windSpeed?: number | null, windGusts?: number | null): string {
    return _getWindPhrase(windSpeed, windGusts);
  }

  static isAssetIcon(icon: string): boolean {
    return _isAssetIcon(icon);
  }

  static getWindDirection(degrees: number): string {
    return _getWindDirection(degrees);
  }

  static getTemperatureColorClass(temp?: number | null): string {
    return _getTemperatureColorClass(temp);
  }

  static formatTemperature(temp: number | null | undefined, decimals: number = 1): string {
    return _formatTemperature(temp, decimals);
  }

  static formatTime(date: Date, timezone?: string): string {
    return _formatTime(date, timezone);
  }

  static formatDate(date: Date, timeZone?: string): string {
    return _formatDate(date, timeZone);
  }

  static getFeelsLikeTemperature(temperature: number, windSpeed: number, humidity: number) {
    return _getFeelsLikeTemperature(temperature, windSpeed, humidity);
  }

  static getPollenAlertLevel(pollenType: 'alder' | 'birch' | 'grass' | 'mugwort' | 'olive' | 'ragweed', value: number | null) {
    return _getPollenAlertLevel(pollenType, value);
  }

  static getPollenTypeName(type: string): string {
    return _getPollenTypeName(type);
  }

  static getMoonPhase(date: Date) {
    return _getMoonPhase(date);
  }

  static generateDailySummary(weatherData: WeatherData, dayIndex: number = 0): string {
    return _generateDailySummary(weatherData, dayIndex);
  }

  static getThunderstormRisk(cape: number | null, liftedIndex: number | null, thunderProb: number | null) {
    return _getThunderstormRisk(cape, liftedIndex, thunderProb);
  }

  /**
   * Fetch historical weather data for a specific date from Open-Meteo Archive API
   * @param lat Latitude
   * @param lon Longitude
   * @param date Date string in YYYY-MM-DD format
   * @returns Historical weather data for that day
   */
  static async fetchHistoricalWeather(
    lat: number,
    lon: number,
    date: string
  ): Promise<{
    temp_min: number | null;
    temp_max: number | null;
    precipitation: number | null;
    sunshine_hours: number | null;
    wind_speed_max: number | null;
    weather_code: number | null;
    pressure: number | null;
  }> {
    type HistoricalResult = {
      temp_min: number | null;
      temp_max: number | null;
      precipitation: number | null;
      sunshine_hours: number | null;
      wind_speed_max: number | null;
      weather_code: number | null;
      pressure: number | null;
    };

    const cacheKey = `historical_${lat.toFixed(2)}_${lon.toFixed(2)}_${date}`;

    // Check cache first (historical data doesn't change)
    const cached = this.getGenericCache<HistoricalResult>(cacheKey, this.HISTORICAL_CACHE_TTL);
    if (cached) return cached;

    const params = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lon),
      start_date: date,
      end_date: date,
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,sunshine_duration,wind_speed_10m_max,weather_code',
      hourly: 'surface_pressure',
      timezone: 'Europe/Berlin',
    });

    const response = await fetch(`https://archive-api.open-meteo.com/v1/archive?${params}`);

    if (!response.ok) {
      throw new Error('Historische Wetterdaten konnten nicht geladen werden');
    }

    const data = await response.json();

    if (!data.daily || data.daily.time?.length === 0) {
      return {
        temp_min: null,
        temp_max: null,
        precipitation: null,
        sunshine_hours: null,
        wind_speed_max: null,
        weather_code: null,
        pressure: null,
      };
    }

    // Calculate average pressure from hourly data (noon value as representative)
    let pressure: number | null = null;
    if (data.hourly?.surface_pressure && data.hourly.surface_pressure.length >= 12) {
      pressure = data.hourly.surface_pressure[12]; // Noon value
    }

    const result: HistoricalResult = {
      temp_min: data.daily.temperature_2m_min?.[0] ?? null,
      temp_max: data.daily.temperature_2m_max?.[0] ?? null,
      precipitation: data.daily.precipitation_sum?.[0] ?? null,
      sunshine_hours: data.daily.sunshine_duration?.[0] ? data.daily.sunshine_duration[0] / 3600 : null,
      wind_speed_max: data.daily.wind_speed_10m_max?.[0] ?? null,
      weather_code: data.daily.weather_code?.[0] ?? null,
      pressure,
    };

    // Store in cache (historical data is immutable)
    this.setGenericCache(cacheKey, result);

    return result;
  }
}

