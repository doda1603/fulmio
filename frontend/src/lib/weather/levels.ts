/** Classification of the UV index (WHO) with text color for light and dark cards. */
export interface UvLevel {
  label: string;
  color: string;
}

export function getUvLevel(uv: number): UvLevel {
  if (uv >= 11) return { label: 'extrem', color: 'text-purple-600 dark:text-purple-400' };
  if (uv >= 8) return { label: 'sehr hoch', color: 'text-red-600 dark:text-red-400' };
  if (uv >= 6) return { label: 'hoch', color: 'text-orange-600 dark:text-orange-400' };
  if (uv >= 3) return { label: 'mäßig', color: 'text-yellow-700 dark:text-yellow-400' };
  return { label: 'niedrig', color: 'text-green-600 dark:text-green-400' };
}

/** Level of the European Air Quality Index with badge color (background + text). */
export interface AqiBand {
  max: number;
  label: string;
  color: string;
  text: string;
}

// EAQI levels: 0–20 good … >100 extremely poor
export const AQI_BANDS: AqiBand[] = [
  { max: 20, label: 'Gut', color: 'bg-emerald-500', text: 'text-white' },
  { max: 40, label: 'Akzeptabel', color: 'bg-lime-500', text: 'text-lime-950' },
  { max: 60, label: 'Mäßig', color: 'bg-yellow-400', text: 'text-yellow-950' },
  { max: 80, label: 'Schlecht', color: 'bg-orange-500', text: 'text-white' },
  { max: 100, label: 'Sehr schlecht', color: 'bg-red-600', text: 'text-white' },
  { max: Infinity, label: 'Extrem schlecht', color: 'bg-purple-700', text: 'text-white' },
];

export function getAqiBand(aqi: number | null): AqiBand | null {
  if (aqi === null || !Number.isFinite(aqi)) return null;
  return AQI_BANDS.find((b) => aqi < b.max) ?? AQI_BANDS[AQI_BANDS.length - 1];
}

/** Color of a temperature for gradient bars (cold blue → hot red). */
export function getTemperatureHex(temp: number): string {
  if (temp <= -10) return '#6366f1';
  if (temp <= -5) return '#818cf8';
  if (temp <= 0) return '#93c5fd';
  if (temp <= 5) return '#67e8f9';
  if (temp <= 10) return '#6ee7b7';
  if (temp <= 15) return '#86efac';
  if (temp <= 20) return '#fde047';
  if (temp <= 25) return '#fbbf24';
  if (temp <= 30) return '#fb923c';
  if (temp <= 35) return '#f87171';
  return '#dc2626';
}

/** Ring color for the agreement of the models, the same levels as in `ConfidenceIndicator`. */
export function getModelAgreementHex(value: number): string {
  if (value >= 80) return '#22c55e';
  if (value >= 60) return '#84cc16';
  if (value >= 40) return '#eab308';
  if (value >= 20) return '#f97316';
  return '#ef4444';
}

/** Agreement of the models in the daily consensus (0–100). Describes agreement, not a hit rate. */
export function getModelAgreementLabel(value: number): string {
  if (value >= 80) return 'Modelle sehr einig';
  if (value >= 60) return 'Eher einig';
  if (value >= 40) return 'Etwas uneinig';
  if (value >= 20) return 'Stark uneinig';
  return 'Sehr uneinig';
}
