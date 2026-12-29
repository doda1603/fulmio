export type WeatherHazardLevel = 'info' | 'watch' | 'warning';
import type { IconName } from '../icons/glyphs';

export interface WeatherHazard {
  id: string;
  level: WeatherHazardLevel;
  title: string;
  description: string;
  icon: IconName;
  /** True for DWD CAP / authority alerts */
  official?: boolean;
  source?: string;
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
    precipitationProbability: Float32Array | null;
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
    snowDepth?: number;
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
    /** Snow depth in meters */
    snowDepth?: Float32Array | null;
    /** Temperature of the ground surface; under a snow cover that of the ground beneath */
    groundTemperature?: Float32Array | null;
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
  /** Last timestamp covered by DWD radar nowcast; afterwards precipitation is the NWP model. */
  precipSourceUntil?: Date | null;
  precipInsight?: PrecipInsight | null;
  nowcastSteps?: NowcastStep[];
  /** HymecNG radar classification at the location (analysis, current time only). */
  nowcastPrecipType?: string;
  /** DWD KONRAD3D convective cells near the location. */
  thunderstormCells?: ThunderstormCell[];
  /** Sun mix (satellite + calibrated models); missing as long as it is not loaded. */
  sunshine?: SunshineInfo;
}

/** State of the sunshine duration from the sun mix (lib/weather/sunshine.ts). */
export interface SunshineInfo {
  issuedAt: Date;
  /** End of the last satellite measurement; up to then the sunshine duration is measured. */
  observedUntil: Date | null;
  /** End of the half hour that `sunFractionNow` refers to. */
  nowTime: Date | null;
  /** Measured share of sun of the last half hour (0–1); null at night or without a measurement. */
  sunFractionNow: number | null;
  /** Measured global radiation relative to the cloudless sky (≈ 1 clear, ≈ 0.3 overcast). */
  clearSkyIndexNow: number | null;
  /** Sun already measured today in seconds. */
  observedTodaySeconds: number | null;
  /** Possible sun in seconds (sun high enough), matching hourly.time. */
  possibleHourly: Float32Array | null;
  /** Like `possibleHourly` for minutely15.time. */
  possibleMinutely15: Float32Array | null;
  /** Possible sun per day in seconds, matching daily.time. */
  possibleDaily: (number | null)[];
  /** Mix for this area readjusted to satellite measurements (otherwise default values). */
  calibrated: boolean;
  calibrationDays: number;
}

export type PrecipInsightKind = 'rain_in' | 'raining' | 'rain_until' | 'dry';

export interface PrecipInsight {
  kind: PrecipInsightKind;
  minutes?: number;
  until?: Date;
  isSnow?: boolean;
  isHail?: boolean;
  isFreezing?: boolean;
  /** Display noun from the HymecNG radar classification (e.g. "Graupel", "Hagel"). */
  noun?: string;
}

export interface NowcastStep {
  time: Date;
  precipitation: number;
  rateMmH: number;
}

/** One DWD KONRAD3D convective cell relative to the query point. */
export interface ThunderstormCell {
  id: string;
  lat: number;
  lon: number;
  speedKmh: number;
  detections: number;
  hail: boolean;
  gust: boolean;
  heavyRain: boolean;
  heavyRainMm: number;
  severityPoints: number;
  maxGustKmh: number;
  lightningRate: number;
  mesocyclone: boolean;
  distanceKm: number;
  overhead: boolean;
  approaching: boolean;
  etaMinutes?: number;
  closestApproachKm: number;
  /** Direction of movement (0 = north, clockwise), missing without a reliable track */
  headingDeg?: number;
}

export interface ThunderstormCellsPayload {
  available: boolean;
  message?: string;
  source?: string;
  issuedAt?: string | null;
  cells?: ThunderstormCell[];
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
  time: number[];           // Unix timestamps
  tempMean: (number | null)[];
  precipMean: (number | null)[];
  rainMean: (number | null)[];
  snowMean: (number | null)[];
  windSpeedMean: (number | null)[];
  windDirDominant: (number | null)[];
  cloudCoverMean: (number | null)[];
  humidityMean: (number | null)[];
  dewPointMean: (number | null)[];
  precipProb: (number | null)[];     // % of members with precip > 0.1mm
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
  /** Visibility in meters; below 1 km without precipitation the icon shows fog */
  visibility?: number | null;
  thunderstormProbability?: number | null;
  lightningPotential?: number | null;
  cape?: number | null;
  liftedIndex?: number | null;
  /** Thunderstorm is already certain, e.g. because one hour of the day shows a thunderstorm */
  thunder?: boolean;
  /** WMO weather code of the slot; only read for freezing rain (56, 57, 66, 67) */
  weatherCode?: number | null;
  daylightHours?: number | null;
  /** Min/max cloud cover over sub-intervals (e.g. 15 min); for wording with changing cloud cover */
  cloudCoverMin?: number | null;
  cloudCoverMax?: number | null;
  /** Sum of sunshine_duration (seconds) over the same intervals */
  phaseSunshineSecondsTotal?: number | null;
  /** Theoretical maximum of sunshine in seconds (e.g. number of slots × 900) */
  phaseSunshineSecondsPossible?: number | null;
  /** If false, no wind/gust text is appended automatically. Default (undefined): appended. */
  includeWindInDescription?: boolean;
}

export type PollenType = 'alder' | 'birch' | 'grass' | 'mugwort' | 'olive' | 'ragweed';

export interface FeelsLikeResult {
  feelsLike: number;
  type: 'wind_chill' | 'heat_index' | 'normal';
  description: string;
}

export interface PollenAlertResult {
  level: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
  color: string;
  advice: string;
}

export interface MoonPhaseResult {
  phase: number;
  name: string;
  emoji: string;
  illumination: number;
  isWaxing: boolean;
}

export interface FogInfo {
  hasFog: boolean;
  hasDenseFog: boolean;
  hasMist: boolean;
  level: 'none' | 'mist' | 'fog' | 'dense';
  label: string;
  visibility: number | null;
}

export interface ThunderstormRiskResult {
  risk: 'minimal' | 'low' | 'medium' | 'high' | 'very_high';
  label: string;
  color: string;
}
