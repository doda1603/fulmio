import { t } from '@lingui/core/macro';
import { GLYPHS, type IconName } from '../icons/glyphs';
import { SKY_CLOUD_RGB, SKY_STOPS, type SkySceneKey } from './skyScene';

// Common parts of the weather images for sharing (shareCardCanvas.ts, shareForecastCanvas.ts):
// sky, font, icons and saving as JPEG.

export const FONT = '"Mona Sans", "Outfit", ui-sans-serif, system-ui, sans-serif';
export const WHITE = '#ffffff';
export const DIM = 'rgba(255, 255, 255, 0.76)';
export const BRAND = t`Fulmio Wetter`;

export type Ctx = CanvasRenderingContext2D;

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function seededRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Number with a real minus sign instead of a hyphen */
export const withMinus = (value: number) => String(value).replace('-', '−');

export const rgba = (triplet: string, alpha: number) => `rgba(${triplet.split(' ').join(', ')}, ${alpha})`;

// ---- Sky ----

/** Gradient like `skyGradient(key, 165)` in CSS over the whole area */
export function drawSkyGradient(ctx: Ctx, key: SkySceneKey, width: number, height: number) {
  const [top, mid, bottom] = SKY_STOPS[key];
  const angle = (165 * Math.PI) / 180;
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
  const gradient = ctx.createLinearGradient(
    width / 2 - dx * half,
    height / 2 - dy * half,
    width / 2 + dx * half,
    height / 2 + dy * half,
  );
  gradient.addColorStop(0, top);
  gradient.addColorStop(0.55, mid);
  gradient.addColorStop(1, bottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

/** Soft spot: radial gradient, squashed into an ellipse */
export function drawGlow(ctx: Ctx, x: number, y: number, rx: number, ry: number, stops: [number, string][]) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Position of the clouds in percent of the cloud band, width in percent of the image width
const CLOUDS_NEAR = [
  { x: 56, y: 12, w: 46, alpha: 0.5 },
  { x: -10, y: 34, w: 50, alpha: 0.34 },
  { x: 60, y: 62, w: 40, alpha: 0.4 },
];
const CLOUDS_FAR = [
  { x: 10, y: 0, w: 58, alpha: 0.42 },
  { x: 68, y: 30, w: 50, alpha: 0.4 },
  { x: 24, y: 78, w: 56, alpha: 0.34 },
  { x: -16, y: 14, w: 44, alpha: 0.36 },
];
/** Clouds stay faint, so white text on them remains readable */
const CLOUD_ALPHA = 0.5;

function drawCloud(ctx: Ctx, x: number, y: number, width: number, color: string, alpha: number) {
  const height = width * 0.34;
  const puffs = [
    { dx: 0.5, dy: 0.62, rx: 0.5, ry: 0.36 },
    { dx: 0.32, dy: 0.42, rx: 0.26, ry: 0.4 },
    { dx: 0.6, dy: 0.34, rx: 0.3, ry: 0.46 },
  ];
  for (const puff of puffs) {
    drawGlow(ctx, x + width * puff.dx, y + height * puff.dy, width * puff.rx, height * puff.ry, [
      [0, rgba(color, alpha)],
      [0.55, rgba(color, alpha * 0.55)],
      [1, rgba(color, 0)],
    ]);
  }
}

/** Clouds in the upper band of height `band`; `clouds` 0–1 as in `SkyScene.clouds` */
export function drawCloudBand(ctx: Ctx, key: SkySceneKey, clouds: number, width: number, band: number) {
  const color = SKY_CLOUD_RGB[key];
  const layers = [
    { clouds: CLOUDS_FAR, opacity: clamp01((clouds - 0.4) * 2) },
    { clouds: CLOUDS_NEAR, opacity: clamp01(clouds * 1.6) },
  ];
  for (const layer of layers) {
    if (layer.opacity <= 0) continue;
    for (const cloud of layer.clouds) {
      drawCloud(
        ctx,
        (cloud.x / 100) * width,
        (cloud.y / 100) * band,
        (cloud.w / 100) * width,
        color,
        cloud.alpha * layer.opacity * CLOUD_ALPHA,
      );
    }
  }
}

// ---- Text and icons ----

export function setFont(ctx: Ctx, weight: number, size: number) {
  ctx.font = `${weight} ${size}px ${FONT}`;
}

/** Shrinks the font until the text fits; below that an ellipsis truncates it. Returns the text. */
export function fitText(
  ctx: Ctx,
  text: string,
  weight: number,
  size: number,
  maxWidth: number,
  minSize: number,
): string {
  let current = size;
  setFont(ctx, weight, current);
  while (ctx.measureText(text).width > maxWidth && current > minSize) {
    current -= 2;
    setFont(ctx, weight, current);
  }
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut.trimEnd()}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Wraps text into lines at word boundaries (font must be set); the last line ends with … if necessary */
export function wrapText(ctx: Ctx, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (!line || ctx.measureText(next).width <= maxWidth) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = `${kept[maxLines - 1]} ${lines.slice(maxLines).join(' ')}`;
  while (last.length > 1 && ctx.measureText(`${last.trimEnd()}…`).width > maxWidth) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.trimEnd()}…`;
  return kept;
}

/** Soft shadow behind text that may lie on clouds or sunshine */
export function withTextShadow(ctx: Ctx, draw: () => void) {
  ctx.save();
  ctx.shadowColor = 'rgba(2, 6, 23, 0.32)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 2;
  draw();
  ctx.restore();
}

const glyphPaths = new Map<IconName, Path2D[]>();

/** Phosphor icon from lib/icons/glyphs (256 grid), top left corner at x/y */
export function drawGlyph(ctx: Ctx, name: IconName, x: number, y: number, size: number, color: string) {
  let paths = glyphPaths.get(name);
  if (!paths) {
    paths = [...GLYPHS[name].p.matchAll(/\sd="([^"]+)"/g)].map((match) => new Path2D(match[1]));
    glyphPaths.set(name, paths);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 256, size / 256);
  ctx.fillStyle = color;
  for (const path of paths) ctx.fill(path);
  ctx.restore();
}

const iconCache = new Map<string, Promise<HTMLImageElement | null>>();

/**
 * Weather icon as an image. Some browsers do not draw SVGs without width and height onto a
 * canvas, so the file gets both and is loaded as a data: URL.
 */
export function loadIcon(src: string): Promise<HTMLImageElement | null> {
  let pending = iconCache.get(src);
  if (!pending) {
    pending = (async () => {
      try {
        let url = src;
        if (src.endsWith('.svg')) {
          const response = await fetch(src);
          if (!response.ok) return null;
          const text = await response.text();
          const sized = /<svg[^>]*\swidth=/.test(text) ? text : text.replace('<svg', '<svg width="256" height="256"');
          url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`;
        }
        const image = new Image();
        image.src = url;
        await image.decode();
        return image;
      } catch {
        return null;
      }
    })();
    iconCache.set(src, pending);
    // Do not remember failures
    void pending.then((image) => {
      if (!image) iconCache.delete(src);
    });
  }
  return pending;
}

export function roundedRect(ctx: Ctx, x: number, y: number, width: number, height: number, radius: number) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

/** Loads Mona Sans; without it the image is drawn with a fallback font */
export function loadShareFonts(): Promise<unknown> {
  return Promise.all(
    [500, 600].map((weight) => document.fonts?.load(`${weight} 48px "Mona Sans"`).catch(() => null)),
  );
}

/** JPEG instead of PNG: gradients and soft clouds make a PNG larger than 1 MB */
export function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(t`Bild konnte nicht erzeugt werden`))),
      'image/jpeg',
      0.92,
    );
  });
}
