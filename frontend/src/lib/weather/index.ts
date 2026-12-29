// Types
export type {
  WeatherHazardLevel,
  WeatherHazard,
  WeatherData,
  ModelCompareData,
  EnsembleDayData,
  EnsembleData,
  WeatherIconParams,
  PollenType,
  FeelsLikeResult,
  PollenAlertResult,
  MoonPhaseResult,
  FogInfo,
  ThunderstormRiskResult,
  PrecipInsight,
  PrecipInsightKind,
  NowcastStep,
} from './types';

// Utils
export {
  formatTemperature,
  formatTime,
  formatDate,
  getWindDirection,
  getTemperatureColorClass,
  isAssetIcon,
  getWindBaseTerm,
  getWindPhrase,
  buildTodayTimePhraseFromSegments,
  getDateKeyInTimezone,
  getHourInTimezone,
  getNearestHourlyIndex,
} from './utils';

// Icons
export {
  getWeatherIcon,
  getWeatherIconPng,
  estimateDaylightHours,
  computeCloudCoverFromSunshine,
  getSunshineRatio,
} from './icons';

// Descriptions
export {
  getWeatherDescription,
  getFogInfo,
  generateDailySummary,
} from './descriptions';

// Astronomy & Climate
export {
  getFeelsLikeTemperature,
  getPollenAlertLevel,
  getPollenTypeName,
  getMoonPhase,
  getThunderstormRisk,
} from './astronomy';

// Section scroll helpers
export {
  scrollToWeatherSection,
} from './weatherAtAGlance';
export {
  type HourlyMiniTimelinePoint,
} from './hourlyMiniTimeline';
export {
  buildVirtualCurrent,
  getSelectedDayIndex,
  isSevereWeatherMode,
  resolveHourIndexForSlot,
  resolveSelectedHourIndex,
  type ForecastSlotSelection,
  type ForecastSlotSource,
} from './virtualCurrent';

// Hazards
export {
  detectHazards,
  konradCellHazards,
} from './hazards';
export {
  withRadarNowcast,
  fetchRadarNowcast,
  fetchNowcastMap,
  fetchThunderstormCells,
} from './radarNowcast';
export {
  formatPrecipInsightLabel,
  formatPrecipInsightIcon,
  formatPrecipSourceCaption,
  applyRadarNowcast,
  overlayNowcastOnSnapshot,
} from './applyRadarNowcast';

export {
  WEATHER_MODEL_OPTIONS,
  METNO_NORDIC_COVERAGE,
  METNO_NORDIC_OUT_OF_COVERAGE_MESSAGE,
  getModelMeta,
  getModelShortLabel,
  getForecastDaysForModel,
  isMetnoNordicCoverage,
  modelSupportsMinutely15,
  type WeatherModelMeta,
  type ModelCoverageBox,
} from './models';
