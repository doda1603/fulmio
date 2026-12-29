import { curveMonotoneX, line as d3Line } from 'd3';
import type { ShareCard, ShareCardHour } from './shareCard';
import {
  BRAND,
  canvasToJpeg,
  clamp01,
  DIM,
  drawCloudBand,
  drawGlow,
  drawGlyph,
  drawSkyGradient,
  fitText,
  lerp,
  loadIcon,
  loadShareFonts,
  roundedRect,
  seededRandom,
  setFont,
  WHITE,
  withMinus,
  withTextShadow,
  type Ctx,
} from './shareCanvasKit';
import { moonLitPath, SKY_HORIZON_GLOW } from './skyScene';

// Draws the weather image for sharing onto a canvas: the sky of the weather page, with place,
// temperature, daily values, curve and the next days on it. Content comes from shareCard.ts.
// Portrait 4:5, messengers show that without cropping. JPEG instead of PNG: gradients, stars and
// soft clouds make a PNG larger than 1 MB, as a JPEG the image stays at about 200 KB.

export const SHARE_CARD_SIZE = { width: 1080, height: 1350 } as const;

const W = SHARE_CARD_SIZE.width;
const H = SHARE_CARD_SIZE.height;
const PAD = 72;

function mixHex(a: string, b: string, t: number): string {
  const part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const rgb = [0, 1, 2].map((i) => Math.round(lerp(part(a, i), part(b, i), t)));
  return `rgb(${rgb.join(', ')})`;
}

// Sun and moon are at the top right next to place and temperature, never behind text
const ORB = { x0: 0.7 * W, x1: 0.9 * W, base: 318, peak: 138, radius: 48 } as const;

function drawStars(ctx: Ctx, strength: number) {
  if (strength <= 0) return;
  ctx.save();
  ctx.fillStyle = WHITE;
  for (let i = 0; i < 64; i++) {
    const x = seededRandom(i * 7 + 1) * W;
    // Only above the sentence about the weather, below it nothing should twinkle between the numbers
    const y = seededRandom(i * 13 + 2) * H * 0.36;
    const radius = 1.8 + seededRandom(i * 17 + 3) * 2.6;
    ctx.globalAlpha = strength * (0.45 + seededRandom(i * 19 + 4) * 0.55);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Below this (overcast sky) only a bright glow remains of the sun */
const SUN_DISC_FROM = 0.3;

function drawSun(ctx: Ctx, x: number, y: number, opacity: number, altitude: number) {
  // A low sun turns orange
  const warm = clamp01(1 - altitude / 0.45);
  const r = ORB.radius;
  ctx.save();
  if (opacity < SUN_DISC_FROM) {
    ctx.globalAlpha = clamp01(opacity * 2.4);
    drawGlow(ctx, x, y, r * 4.4, r * 4.4, [
      [0, 'rgba(255, 244, 214, 0.5)'],
      [0.4, 'rgba(255, 236, 190, 0.18)'],
      [0.75, 'rgba(255, 230, 180, 0)'],
    ]);
    ctx.restore();
    return;
  }
  ctx.globalAlpha = opacity;
  drawGlow(ctx, x, y, r * 4.4, r * 4.4, [
    [0, 'rgba(255, 236, 170, 0.42)'],
    [0.34, 'rgba(255, 200, 110, 0.16)'],
    [0.66, 'rgba(255, 180, 80, 0)'],
  ]);
  drawGlow(ctx, x, y, r * 1.7, r * 1.7, [
    [0.5, warm > 0.5 ? 'rgba(255, 150, 70, 0.5)' : 'rgba(255, 232, 150, 0.5)'],
    [1, 'rgba(255, 200, 110, 0)'],
  ]);
  const disc = ctx.createRadialGradient(x - r * 0.16, y - r * 0.2, 0, x, y, r);
  disc.addColorStop(0, '#fffdf2');
  disc.addColorStop(0.62, mixHex('#ffe9a3', '#ffb057', warm));
  disc.addColorStop(1, mixHex('#ffd66b', '#ff8a3d', warm));
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawMoon(ctx: Ctx, x: number, y: number, opacity: number, moon: ShareCard['moon']) {
  const r = ORB.radius * 0.88;
  ctx.save();
  ctx.globalAlpha = opacity;
  drawGlow(ctx, x, y, r * 3.6, r * 3.6, [
    [0, 'rgba(200, 214, 255, 0.3)'],
    [0.4, 'rgba(180, 200, 255, 0.1)'],
    [0.7, 'rgba(180, 200, 255, 0)'],
  ]);
  ctx.fillStyle = 'rgba(226, 232, 255, 0.16)';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  const lit = moonLitPath(moon.illumination, moon.waxing);
  if (lit) {
    // Path in a 32 box with radius 13
    const scale = r / 13;
    ctx.translate(x - 16 * scale, y - 16 * scale);
    ctx.scale(scale, scale);
    ctx.fillStyle = '#f4f1de';
    ctx.fill(new Path2D(lit));
  }
  ctx.restore();
}

/** Height of the cloud band at the top of the image */
const CLOUD_BAND = 520;

function drawSky(ctx: Ctx, card: ShareCard) {
  drawSkyGradient(ctx, card.scene.key, W, H);

  const glow = SKY_HORIZON_GLOW[card.scene.key] ?? 0;
  if (glow > 0) {
    ctx.save();
    ctx.globalAlpha = glow;
    drawGlow(ctx, 0.8 * W, ORB.base + 40, 0.6 * W, 260, [
      [0, 'rgba(255, 170, 90, 0.45)'],
      [0.7, 'rgba(255, 120, 80, 0)'],
    ]);
    drawGlow(ctx, 0.5 * W, H - 160, 1.2 * W, 230, [
      [0, 'rgba(255, 140, 100, 0.3)'],
      [0.75, 'rgba(255, 120, 80, 0)'],
    ]);
    ctx.restore();
  }

  drawStars(ctx, card.scene.stars);

  const { body, progress, altitude } = card.celestial;
  const x = lerp(ORB.x0, ORB.x1, clamp01(progress));
  const y = lerp(ORB.base, ORB.peak, clamp01(altitude));
  if (body === 'sun' && card.scene.sun > 0) drawSun(ctx, x, y, card.scene.sun, altitude);
  if (body === 'moon' && card.scene.moon > 0) drawMoon(ctx, x, y, card.scene.moon, card.moon);

  drawCloudBand(ctx, card.scene.key, card.scene.clouds, W, CLOUD_BAND);
}

// ---- Content ----

function drawHeader(ctx: Ctx, card: ShareCard) {
  withTextShadow(ctx, () => {
    ctx.fillStyle = WHITE;
    ctx.textAlign = 'left';
    // Sun or moon are to the right of it
    const place = fitText(ctx, card.place, 600, 76, 0.56 * W, 44);
    ctx.fillText(place, PAD, 156);
    ctx.fillStyle = DIM;
    setFont(ctx, 500, 36);
    ctx.fillText(card.dateLine, PAD, 212);
  });
}

function drawNow(ctx: Ctx, card: ShareCard, icon: HTMLImageElement | null) {
  const baseline = 468;
  let right = PAD;
  withTextShadow(ctx, () => {
    ctx.fillStyle = WHITE;
    ctx.textAlign = 'left';
    const number = withMinus(card.temperature);
    let size = 236;
    setFont(ctx, 600, size);
    while (ctx.measureText(number).width > 360 && size > 150) {
      size -= 6;
      setFont(ctx, 600, size);
    }
    ctx.fillText(number, PAD - 8, baseline);
    right = PAD - 8 + ctx.measureText(number).width;
    // Degree sign smaller and raised, as in the hero
    setFont(ctx, 500, size * 0.5);
    ctx.fillText('°', right + 4, baseline - size * 0.36);
    right += 4 + ctx.measureText('°').width;
  });
  if (icon) ctx.drawImage(icon, right + 22, baseline - 236 * 0.36 - 78, 156, 156);

  withTextShadow(ctx, () => {
    ctx.fillStyle = WHITE;
    const line = fitText(ctx, card.conditionLine, 600, 50, W - 2 * PAD, 38);
    ctx.fillText(line, PAD, 556);
  });
}

function drawFacts(ctx: Ctx, card: ShareCard) {
  const baseline = 648;
  let iconSize = 44;
  let fontSize = 44;
  let gap = 44;
  const measure = () => {
    setFont(ctx, 500, fontSize);
    const widths = card.facts.map((fact) => iconSize + 10 + ctx.measureText(fact.text).width);
    return { widths, total: widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, card.facts.length - 1) };
  };
  let { widths, total } = measure();
  if (total > W - 2 * PAD) {
    gap = 24;
    ({ widths, total } = measure());
  }
  // With an amount and long values the row is set smaller if necessary, instead of running past the edge
  while (total > W - 2 * PAD && fontSize > 32) {
    fontSize -= 2;
    iconSize = fontSize;
    ({ widths, total } = measure());
  }

  let x = PAD;
  withTextShadow(ctx, () => {
    ctx.textAlign = 'left';
    card.facts.forEach((fact, i) => {
      drawGlyph(ctx, fact.icon, x, baseline - iconSize * 0.86, iconSize, DIM);
      ctx.fillStyle = WHITE;
      ctx.fillText(fact.text, x + iconSize + 10, baseline);
      x += widths[i] + gap;
    });
  });
}

const CURVE = { left: PAD + 44, right: W - PAD - 44, top: 800, bottom: 884, labelY: 962 } as const;

function drawCurve(ctx: Ctx, hours: ShareCardHour[]) {
  if (hours.length < 2) return;
  const px = (hour: ShareCardHour) => lerp(CURVE.left, CURVE.right, hour.x);
  const py = (hour: ShareCardHour) => lerp(CURVE.top, CURVE.bottom, clamp01(hour.y));
  const path = d3Line<ShareCardHour>().x(px).y(py).curve(curveMonotoneX).context(ctx);

  // Area under the curve, fading out toward the bottom
  ctx.save();
  const fade = ctx.createLinearGradient(0, CURVE.top, 0, CURVE.bottom + 44);
  fade.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
  fade.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.beginPath();
  path(hours);
  ctx.lineTo(px(hours[hours.length - 1]), CURVE.bottom + 44);
  ctx.lineTo(px(hours[0]), CURVE.bottom + 44);
  ctx.closePath();
  ctx.fillStyle = fade;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  path(hours);
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'center';
  for (const hour of hours) {
    if (!hour.label) continue;
    const x = px(hour);
    const y = py(hour);
    ctx.fillStyle = WHITE;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fill();
    withTextShadow(ctx, () => {
      ctx.fillStyle = WHITE;
      setFont(ctx, 600, 40);
      ctx.fillText(`${withMinus(hour.temperature)}°`, x + 6, y - 26);
      ctx.fillStyle = DIM;
      setFont(ctx, 500, 32);
      ctx.fillText(hour.label ?? '', x, CURVE.labelY);
    });
  }
}

const DAYS = { top: 1010, height: 226, width: 296, gap: 24, radius: 34 } as const;

function drawDays(ctx: Ctx, card: ShareCard, icons: (HTMLImageElement | null)[]) {
  const count = card.days.length;
  if (count === 0) return;
  const total = count * DAYS.width + (count - 1) * DAYS.gap;
  let x = (W - total) / 2;
  ctx.textAlign = 'center';
  card.days.forEach((day, i) => {
    roundedRect(ctx, x, DAYS.top, DAYS.width, DAYS.height, DAYS.radius);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.11)';
    ctx.fill();
    const center = x + DAYS.width / 2;
    ctx.fillStyle = DIM;
    setFont(ctx, 500, 34);
    ctx.fillText(day.label, center, DAYS.top + 54);
    const icon = icons[i];
    if (icon) ctx.drawImage(icon, center - 48, DAYS.top + 68, 96, 96);
    ctx.fillStyle = WHITE;
    setFont(ctx, 600, 40);
    ctx.fillText(day.range, center, DAYS.top + 204);
    x += DAYS.width + DAYS.gap;
  });
}

function drawFooter(ctx: Ctx) {
  ctx.textAlign = 'center';
  ctx.fillStyle = DIM;
  setFont(ctx, 500, 30);
  ctx.fillText(BRAND, W / 2, H - 46);
}

/** Draws the image and returns it as a JPEG. */
export async function renderShareCard(card: ShareCard): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas nicht verfügbar');

  // Load font and icons; without them the image is drawn with a fallback font and without the icon
  const [icon, dayIcons] = await Promise.all([
    loadIcon(card.icon),
    Promise.all(card.days.map((day) => loadIcon(day.icon))),
    loadShareFonts(),
  ]);

  drawSky(ctx, card);
  ctx.textBaseline = 'alphabetic';
  drawHeader(ctx, card);
  drawNow(ctx, card, icon);
  drawFacts(ctx, card);
  drawCurve(ctx, card.hours);
  drawDays(ctx, card, dayIcons);
  drawFooter(ctx);

  return canvasToJpeg(canvas);
}
