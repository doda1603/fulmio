import { t } from '@lingui/core/macro';
import type { 
  FeelsLikeResult, 
  PollenAlertResult, 
  MoonPhaseResult, 
  ThunderstormRiskResult,
  PollenType 
} from './types';

/** Steadman apparent temperature (°C, km/h, % RH) — useful in mild conditions */
function apparentTemperatureSteadman(
  temperature: number,
  humidity: number,
  windSpeedKmh: number,
): number {
  const ws = Math.max(0, windSpeedKmh) / 3.6;
  const e =
    (humidity / 100) *
    6.105 *
    Math.exp((17.27 * temperature) / (237.7 + temperature));
  return temperature + 0.33 * e - 0.7 * ws - 4.0;
}

export function getFeelsLikeTemperature(
  temperature: number,
  windSpeed: number,
  humidity: number
): FeelsLikeResult {
  // Wind Chill (Canadian formula, works for °C and km/h)
  if (temperature <= 10 && windSpeed >= 5) {
    const windChill = 13.12 + 0.6215 * temperature - 11.37 * Math.pow(windSpeed, 0.16) + 0.3965 * temperature * Math.pow(windSpeed, 0.16);
    const diff = temperature - windChill;
    let description = '';
    if (diff >= 8) description = t`Sehr kalt durch Wind`;
    else if (diff >= 5) description = t`Deutlich kälter durch Wind`;
    else if (diff >= 2) description = t`Etwas kälter durch Wind`;
    else description = t`Leicht kühler durch Wind`;
    return { feelsLike: Math.round(windChill * 10) / 10, type: 'wind_chill', description };
  }

  // Heat Index (Steadman formula, converted to °C)
  if (temperature >= 27 && humidity >= 40) {
    const T = temperature * 9 / 5 + 32;
    const R = humidity;
    let HI = -42.379 + 2.04901523 * T + 10.14333127 * R
      - 0.22475541 * T * R - 0.00683783 * T * T
      - 0.05481717 * R * R + 0.00122874 * T * T * R
      + 0.00085282 * T * R * R - 0.00000199 * T * T * R * R;
    HI = (HI - 32) * 5 / 9;
    const diff = HI - temperature;
    let description = '';
    if (diff >= 8) description = t`Extreme Schwüle`;
    else if (diff >= 5) description = t`Sehr schwül`;
    else if (diff >= 2) description = t`Schwül`;
    else description = t`Leicht schwül`;
    return { feelsLike: Math.round(HI * 10) / 10, type: 'heat_index', description };
  }

  const apparent = apparentTemperatureSteadman(temperature, humidity, windSpeed);
  const feelsRounded = Math.round(apparent * 10) / 10;
  const diff = feelsRounded - temperature;

  if (Math.abs(diff) < 0.5) {
    return { feelsLike: temperature, type: 'normal', description: '' };
  }

  if (diff < 0) {
    let description = t`Etwas kühler als die Lufttemperatur`;
    if (windSpeed >= 20) description = t`Kühler durch Wind`;
    else if (windSpeed >= 10) description = t`Leicht kühler durch Wind`;
    else if (humidity >= 85) description = t`Unangenehm feucht-kühl`;
    return { feelsLike: feelsRounded, type: 'wind_chill', description };
  }

  let description = t`Etwas wärmer als die Lufttemperatur`;
  if (humidity >= 70 && temperature >= 18) description = t`Etwas schwül`;
  else if (humidity >= 55) description = t`Leicht schwül`;
  return { feelsLike: feelsRounded, type: 'heat_index', description };
}

export function getPollenAlertLevel(
  pollenType: PollenType,
  value: number | null
): PollenAlertResult {
  if (value === null || value < 0) {
    return { level: 0, label: t`Keine Daten`, color: 'text-gray-400', advice: '' };
  }

  // value === 0 means no pollen load at all
  if (value === 0) {
    return { level: 0, label: t`Keine Belastung`, color: 'text-green-500', advice: t`Keine Einschränkungen` };
  }

  // New thresholds based on API analysis (grains/m³)
  // Structure: [traceMax, veryLowMax, lowMax, moderateMax, highMax]
  const thresholds: Record<string, [number, number, number, number, number]> = {
    // Early bloomers (Feb-Apr)
    alder: [1.0, 5, 15, 30, 80],      // Alder
    birch: [1.0, 10, 25, 50, 100],    // Birch
    // Main season (May-Aug)
    grass: [0.5, 3, 10, 25, 50],       // Grasses (lower thresholds due to high potency)
    mugwort: [0.3, 2, 5, 12, 25],      // Mugwort (very allergenic)
    ragweed: [0.3, 2, 5, 12, 25],      // Ragweed (very allergenic)
    // Mediterranean
    olive: [1.0, 10, 30, 60, 150],     // Olive
  };

  const levels = thresholds[pollenType] || [1.0, 10, 25, 50, 100];
  const [traceMax, veryLowMax, lowMax, moderateMax, highMax] = levels;

  // Level 1: Trace amounts (0.1 - traceMax)
  if (value <= traceMax) {
    return { level: 1, label: t`Spuren`, color: 'text-emerald-500', advice: t`Einzelne Pollen nachweisbar` };
  }
  // Level 2: Very low (traceMax - veryLowMax)
  if (value <= veryLowMax) {
    return { level: 2, label: t`Sehr niedrig`, color: 'text-green-500', advice: t`Kaum Belastung für Allergiker` };
  }
  // Level 3: Low (veryLowMax - lowMax)
  if (value <= lowMax) {
    return { level: 3, label: t`Niedrig`, color: 'text-lime-500', advice: t`Geringe Belastung möglich` };
  }
  // Level 4: Moderate (lowMax - moderateMax)
  if (value <= moderateMax) {
    return { level: 4, label: t`Mittel`, color: 'text-yellow-500', advice: t`Allergiker sollten Medikamente bereithalten` };
  }
  // Level 5: High (moderateMax - highMax)
  if (value <= highMax) {
    return { level: 5, label: t`Hoch`, color: 'text-orange-500', advice: t`Aufenthalt im Freien einschränken` };
  }
  // Level 6: Very high (> highMax)
  return { level: 6, label: t`Sehr hoch`, color: 'text-red-500', advice: t`Starke Belastung – draußen meiden` };
}

export function getPollenTypeName(type: string): string {
  const names: Record<string, string> = {
    alder: t`Erle`,
    birch: t`Birke`,
    grass: t`Gräser`,
    mugwort: t`Beifuß`,
    olive: t`Olive`,
    ragweed: t`Ambrosia`,
  };
  return names[type] || type;
}

export function getMoonPhase(date: Date): MoonPhaseResult {
  const synodicMonth = 29.53059;
  const knownNewMoon = new Date(Date.UTC(2000, 0, 6, 18, 14, 0));
  const daysSinceKnown = (date.getTime() - knownNewMoon.getTime()) / (1000 * 60 * 60 * 24);
  const lunarAge = ((daysSinceKnown % synodicMonth) + synodicMonth) % synodicMonth;
  
  const phaseNumber = Math.floor((lunarAge / synodicMonth) * 8) % 8;
  const illumination = Math.round(50 * (1 - Math.cos(2 * Math.PI * lunarAge / synodicMonth)));
  const isWaxing = lunarAge < synodicMonth / 2;
  
  const phases: Array<{ name: string; emoji: string }> = [
    { name: t`Neumond`, emoji: '🌑' },
    { name: t`Zunehmende Sichel`, emoji: '🌒' },
    { name: t`Erstes Viertel`, emoji: '🌓' },
    { name: t`Zunehmender Mond`, emoji: '🌔' },
    { name: t`Vollmond`, emoji: '🌕' },
    { name: t`Abnehmender Mond`, emoji: '🌖' },
    { name: t`Letztes Viertel`, emoji: '🌗' },
    { name: t`Abnehmende Sichel`, emoji: '🌘' },
  ];
  
  return {
    phase: phaseNumber,
    name: phases[phaseNumber].name,
    emoji: phases[phaseNumber].emoji,
    illumination,
    isWaxing,
  };
}

export function getThunderstormRisk(
  cape: number | null,
  liftedIndex: number | null,
  thunderProb: number | null
): ThunderstormRiskResult {
  let score = 0;

  if (cape !== null) {
    if (cape >= 2000) score += 3;
    else if (cape >= 1000) score += 2;
    else if (cape >= 500) score += 1;
  }

  if (liftedIndex !== null) {
    if (liftedIndex <= -6) score += 3;
    else if (liftedIndex <= -4) score += 2;
    else if (liftedIndex <= -2) score += 1;
  }

  if (thunderProb !== null) {
    if (thunderProb >= 70) score += 3;
    else if (thunderProb >= 40) score += 2;
    else if (thunderProb >= 20) score += 1;
  }

  if (score >= 7) return { risk: 'very_high', label: t`Sehr hoch`, color: 'text-purple-500' };
  if (score >= 5) return { risk: 'high', label: t`Hoch`, color: 'text-red-500' };
  if (score >= 3) return { risk: 'medium', label: t`Mittel`, color: 'text-orange-500' };
  if (score >= 1) return { risk: 'low', label: t`Gering`, color: 'text-yellow-500' };
  return { risk: 'minimal', label: t`Minimal`, color: 'text-green-500' };
}
