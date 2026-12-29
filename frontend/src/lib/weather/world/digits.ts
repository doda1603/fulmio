import { highestBetween, type Terrain } from './terrain';

// The temperature as part of the landscape: it stands behind the ridges and is reflected in the lake.

const FONT_WEIGHT = 800;
/** Degree sign smaller than the digits, so that the number stands out on its own */
const DEGREE_SCALE = 0.66;
/** Height of the digits relative to the font size */
export const CAP = 0.73;
/** Margin of the texture, so that nothing sticks to the edge */
const PAD = 0.1;
/** The mountains may cover this much of the foot of the number */
const COVERED = 0.2;
const GAP = 0.025;

const fontOf = (size: number) => `${FONT_WEIGHT} ${size}px 'Mona Sans', 'Outfit', system-ui, sans-serif`;

/** Real minus sign: the hyphen is too short for this size and sits too low */
export const digitText = (temperature: number): string =>
  `${Math.round(temperature)}`.replace('-0', '0').replace('-', '−');

let measure: CanvasRenderingContext2D | null = null;

/** Width of number and degree sign at font size 1 */
export function digitWidth(text: string): number {
  measure ??= document.createElement('canvas').getContext('2d');
  if (!measure) return text.length * 0.62 + 0.3;
  measure.font = fontOf(100);
  const digits = measure.measureText(text).width;
  return (digits + measure.measureText('°').width * DEGREE_SCALE) / 100;
}

/** Draws the number in white onto a canvas; the scene gives it its color */
export function drawDigits(canvas: HTMLCanvasElement, text: string, pixels: number): void {
  const width = digitWidth(text);
  canvas.width = Math.max(1, Math.ceil((width + 2 * PAD) * pixels));
  canvas.height = Math.max(1, Math.ceil((CAP + 2 * PAD) * pixels));
  const g = canvas.getContext('2d');
  if (!g) return;
  g.fillStyle = '#fff';
  g.textBaseline = 'alphabetic';
  g.font = fontOf(pixels);
  const base = (CAP + PAD) * pixels;
  g.fillText(text, PAD * pixels, base);
  const digits = g.measureText(text).width;
  g.font = fontOf(pixels * DEGREE_SCALE);
  g.fillText('°', PAD * pixels + digits, base - CAP * pixels * (1 - DEGREE_SCALE));
}

export interface DigitPlace {
  /** Font size in sky heights */
  size: number;
  /** Baseline in sky heights above the water */
  base: number;
}

export interface DigitRoom {
  /** Width of the image in sky heights */
  width: number;
  /** The open sky reaches up to here (0–1), above it is the header of the page */
  limit: number;
  /** Half width of the mountain profile in the image */
  ridgeHalf: number;
  /** Factor on the height of the mountains, see `ridgeScale` */
  ridgeScale?: number;
}

/**
 * If something tall sits over the sky (severe weather warning), the waterline moves down and the
 * mountains would grow with it. They are then compressed, so that some sky is left for the number.
 */
export const ridgeScale = (limit: number): number => Math.max(0.45, Math.min(1, limit / 0.52));

/**
 * Size and position of the number: as large as possible, with its feet behind the ridges. `widest` is the
 * widest number of the strip, so that the size stays the same while going through the hours.
 */
export function placeDigits(widest: number, terrain: Terrain, room: DigitRoom): DigitPlace {
  const byWidth = (room.width * 0.86) / widest;
  let size = Math.min(byWidth, 0.74);
  let base = 0;
  // Narrower also means: fewer mountains in the way. Two rounds are enough.
  for (let round = 0; round < 3; round++) {
    const half = (size * widest) / 2 / room.ridgeHalf / 2;
    const ridge = highestBetween(terrain, 0.5 - half, 0.5 + half) * (room.ridgeScale ?? 1);
    base = Math.max(0.05, ridge - size * CAP * COVERED);
    const free = room.limit - GAP - base;
    size = Math.min(byWidth, 0.74, Math.max(0.22, free / CAP));
  }
  return { size, base: Math.min(base, Math.max(0.05, room.limit - GAP - size * CAP)) };
}

/** Rectangle of the texture in the image for `WorldFrame.digits` */
export function digitRect(text: string, place: DigitPlace): { x0: number; y0: number; x1: number; y1: number } {
  const half = (digitWidth(text) / 2 + PAD) * place.size;
  // The degree sign pulls to the right, shifted a little the number looks optically centered
  const shift = place.size * 0.07;
  return {
    x0: -half + shift,
    x1: half + shift,
    y0: place.base - PAD * place.size,
    y1: place.base + (CAP + PAD) * place.size,
  };
}
