import { t } from '@lingui/core/macro';

/** Geographic bounding box for regional models (inclusive). */
export interface ModelCoverageBox {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

export interface WeatherModelMeta {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  maxForecastDays: number;
  supportsMinutely15: boolean;
  supportsEnsemble: boolean;
  coverage?: ModelCoverageBox;
}

/** MET Nordic grid: NO, DK, SE, FI, Baltic (conservative box). */
export const METNO_NORDIC_COVERAGE: ModelCoverageBox = {
  minLat: 54,
  maxLat: 71.5,
  minLon: 4,
  maxLon: 32,
};

const DEFAULT_META: Omit<WeatherModelMeta, 'id' | 'label' | 'shortLabel' | 'description'> = {
  maxForecastDays: 14,
  supportsMinutely15: false,
  supportsEnsemble: false,
};

const MODEL_REGISTRY: Record<string, WeatherModelMeta> = {
  best_match: {
    id: 'best_match',
    label: t`Automatisch`,
    shortLabel: t`Auto`,
    description:
      t`Automatische Modellwahl je nach Region/Parameter. Stärke: weltweit (je nach Region). Zeithorizont: dynamisch (kurz–lang).`,
    maxForecastDays: 16,
    supportsMinutely15: true,
    supportsEnsemble: false,
  },
  ecmwf_ifs: {
    id: 'ecmwf_ifs',
    label: 'ECMWF IFS',
    shortLabel: 'ECMWF',
    description:
      t`Globales ECMWF-Modell. Stärke: weltweit, besonders Europa. Zeithorizont: mittel–lang (bis ~15 Tage).`,
    ...DEFAULT_META,
    maxForecastDays: 15,
  },
  ecmwf_aifs025_single: {
    id: 'ecmwf_aifs025_single',
    label: 'ECMWF AIFS 0.25° (Single)',
    shortLabel: 'ECMWF AIFS',
    description:
      t`KI-gestütztes ECMWF (experimentell). Stärke: global. Zeithorizont: mittel–lang (bis ~15 Tage).`,
    ...DEFAULT_META,
    maxForecastDays: 15,
  },
  gfs_seamless: {
    id: 'gfs_seamless',
    label: 'GFS Seamless',
    shortLabel: 'GFS',
    description: t`Nahtlose GFS-Kombination. Stärke: weltweit. Zeithorizont: mittel–lang.`,
    ...DEFAULT_META,
    maxForecastDays: 16,
    supportsEnsemble: true,
  },
  icon_seamless: {
    id: 'icon_seamless',
    label: 'DWD ICON Seamless',
    shortLabel: 'ICON',
    description: t`Nahtloses ICON. Stärke: Deutschland/Europa. Zeithorizont: kurz–mittel.`,
    ...DEFAULT_META,
    maxForecastDays: 16,
    supportsMinutely15: true,
    supportsEnsemble: true,
  },
  icon_d2: {
    id: 'icon_d2',
    label: 'DWD ICON-D2',
    shortLabel: 'ICON-D2',
    description:
      t`Sehr hoch aufgelöst. Stärke: Deutschland/Mitteleuropa. Zeithorizont: kurzfristig (0–2 Tage).`,
    ...DEFAULT_META,
    maxForecastDays: 2,
    supportsMinutely15: true,
    supportsEnsemble: true,
  },
  metno_nordic: {
    id: 'metno_nordic',
    label: 'MET Norway Nordic',
    shortLabel: 'MET Nordic',
    description:
      t`Reines 1-km-Nordic-Modell (stündlich). Nur Nordeuropa, ca. 2,5 Tage. Ohne ECMWF-Blend.`,
    maxForecastDays: 3,
    supportsMinutely15: false,
    supportsEnsemble: false,
    coverage: METNO_NORDIC_COVERAGE,
  },
  metno_seamless: {
    id: 'metno_seamless',
    label: 'MET Norway Seamless',
    shortLabel: 'MET Norway',
    description: t`Nahtlose MET-Kombination. Stärke: Skandinavien/Nordeuropa. Zeithorizont: mittel.`,
    ...DEFAULT_META,
    maxForecastDays: 16,
  },
  knmi_seamless: {
    id: 'knmi_seamless',
    label: 'KNMI Seamless',
    shortLabel: 'KNMI',
    description: t`Nahtlose KNMI-Kombination. Stärke: Benelux/NW-Europa. Zeithorizont: mittel.`,
    ...DEFAULT_META,
    maxForecastDays: 16,
  },
  dmi_seamless: {
    id: 'dmi_seamless',
    label: 'DMI Seamless',
    shortLabel: 'DMI',
    description: t`Nahtlose DMI-Kombination. Stärke: Dänemark/Nordeuropa. Zeithorizont: mittel.`,
    ...DEFAULT_META,
    maxForecastDays: 16,
  },
  meteofrance_seamless: {
    id: 'meteofrance_seamless',
    label: 'Météo-France Seamless',
    shortLabel: 'MétéoFrance',
    description: t`Nahtlose Kombination. Stärke: Frankreich/Europa. Zeithorizont: mittel.`,
    ...DEFAULT_META,
    maxForecastDays: 16,
  },
  ukmo_seamless: {
    id: 'ukmo_seamless',
    label: 'UKMO Seamless',
    shortLabel: 'UKMO',
    description: t`Nahtlose UKMO-Kombination. Stärke: UK/Europa. Zeithorizont: mittel–lang.`,
    ...DEFAULT_META,
    maxForecastDays: 16,
  },
};

/** Models shown in the weather app picker (order preserved). */
export const WEATHER_MODEL_OPTIONS: WeatherModelMeta[] = [
  MODEL_REGISTRY.ecmwf_ifs,
  MODEL_REGISTRY.ecmwf_aifs025_single,
  MODEL_REGISTRY.gfs_seamless,
  MODEL_REGISTRY.icon_seamless,
  MODEL_REGISTRY.icon_d2,
  MODEL_REGISTRY.metno_nordic,
  MODEL_REGISTRY.metno_seamless,
  MODEL_REGISTRY.knmi_seamless,
  MODEL_REGISTRY.dmi_seamless,
  MODEL_REGISTRY.meteofrance_seamless,
  MODEL_REGISTRY.ukmo_seamless,
  MODEL_REGISTRY.best_match,
];

export function getModelMeta(modelId: string): WeatherModelMeta {
  const key = modelId?.trim() || 'best_match';
  return (
    MODEL_REGISTRY[key] ?? {
      id: key,
      label: key.toUpperCase(),
      shortLabel: key.toUpperCase(),
      description: '',
      ...DEFAULT_META,
    }
  );
}

export function getModelShortLabel(modelId: string): string {
  return getModelMeta(modelId).shortLabel;
}

export function modelSupportsMinutely15(modelId: string): boolean {
  const id = modelId?.trim() || 'best_match';
  if (!id || id === 'best_match') return true;
  if (id.startsWith('icon')) return true;
  return getModelMeta(id).supportsMinutely15;
}

export function isMetnoNordicCoverage(lat: number, lon: number): boolean {
  const box = METNO_NORDIC_COVERAGE;
  return lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon;
}

export function getForecastDaysForModel(modelId: string, requested?: number): number {
  const max = getModelMeta(modelId).maxForecastDays;
  const want = requested ?? max;
  return Math.min(Math.max(1, want), max);
}

export const METNO_NORDIC_OUT_OF_COVERAGE_MESSAGE =
  t`Standort liegt außerhalb des MET-Nordic-Gitters (Nordeuropa). Für längere Prognosen MET Norway Seamless oder Automatisch wählen.`;
