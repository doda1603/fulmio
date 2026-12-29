import { contrastRatio, mix, toCss, worldPalette, type PaletteInput, type Rgb } from './palette';
import { seededRandom } from './terrain';

// Each forecast day gets a small sky of its own. It follows the icon, so that
// the two never say different things.

type Weather = Pick<PaletteInput, 'cloud' | 'rain' | 'snow' | 'fog' | 'storm'>;

const DRY: Weather = { cloud: 0, rain: 0, snow: 0, fog: 0, storm: 0 };

/** Name of the icon without path and extension → weather for the palette */
export function weatherOfIcon(icon: string): Weather {
  const name = icon.split('/').pop()?.replace(/\.\w+$/, '') ?? '';
  if (name.startsWith('thunder')) return { ...DRY, cloud: 1, rain: 0.6, storm: 1 };
  if (name.startsWith('nebel')) return { ...DRY, cloud: 0.9, fog: 1 };
  if (name.includes('snow')) return { ...DRY, cloud: name.includes('sunny') ? 0.55 : 0.85, snow: 0.7 };
  if (name.includes('sleet') || name === 'freezing_rain') return { ...DRY, cloud: 0.95, rain: 0.35, snow: 0.3 };
  if (name === 'day_sunny_rain') return { ...DRY, cloud: 0.62, rain: 0.25 };
  if (name.startsWith('sturm')) return { ...DRY, cloud: 0.85, rain: name.includes('rain') ? 0.7 : 0.3 };
  if (name.includes('drizzle')) return { ...DRY, cloud: 0.95, rain: 0.35 };
  if (name.includes('rain')) return { ...DRY, cloud: 1, rain: 0.8 };
  if (name === 'day_cloud' || name === 'night_cloud') return { ...DRY, cloud: 0.95 };
  if (name.includes('cloud')) return { ...DRY, cloud: 0.55 };
  return DRY;
}

export interface DaySky {
  /** Top or left */
  from: Rgb;
  /** Bottom or right */
  to: Rgb;
}

const WHITE: Rgb = [1, 1, 1];
/** White text has to be readable everywhere on the sky */
const MIN_CONTRAST = 4.6;

/** Darkens a color toward `deep` only as far as needed for white text on it to be readable */
export function readable(color: Rgb, deep: Rgb, contrast = MIN_CONTRAST): Rgb {
  for (let t = 0; t < 1; t += 0.04) {
    const c = mix(color, deep, t);
    if (contrastRatio(c, WHITE) >= contrast) return c;
  }
  return deep;
}

export function daySky(icon: string, temperature: number | null): DaySky {
  const weather = weatherOfIcon(icon);
  const palette = worldPalette({ ...weather, sunElevation: 34, temperature: temperature ?? 10 });
  return {
    from: readable(palette.skyTop, palette.deep[1]),
    to: readable(mix(palette.skyMid, palette.water, 0.45), palette.deep[1]),
  };
}

export const daySkyStyle = (sky: DaySky) => ({ '--sky-a': toCss(sky.from), '--sky-b': toCss(sky.to) });

const RIDGE_STEPS = 16;

/** Small mountain range as an area in a 100 × 40 field, slightly different for each day */
export function miniRidge(seed: number, height: number): string {
  const random = seededRandom(seed);
  const phase = random() * 6;
  const points = Array.from({ length: RIDGE_STEPS + 1 }, (_, i) => {
    const x = (i / RIDGE_STEPS) * 100;
    const swell = 0.55 + 0.3 * Math.sin(i * 0.62 + phase) + 0.15 * Math.sin(i * 1.7 + phase * 2);
    const y = 40 - height * (swell + (random() - 0.5) * 0.28);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return `M0 40L${points.join('L')}L100 40Z`;
}
