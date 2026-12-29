import { t } from '@lingui/core/macro';
import { curveMonotoneX, line as d3Line } from 'd3';
import type { PrecipFamily } from './precipKind';
import type { ShareDay, ShareDayHour } from './shareDay';
import {
  BRAND,
  canvasToJpeg,
  clamp01,
  DIM,
  drawCloudBand,
  drawGlyph,
  drawSkyGradient,
  fitText,
  lerp,
  loadIcon,
  loadShareFonts,
  roundedRect,
  setFont,
  WHITE,
  withMinus,
  withTextShadow,
  wrapText,
  type Ctx,
} from './shareCanvasKit';
import { formatDecimal } from './utils';

// Draws "Ein Tag im Detail": place and day, icon with high and low, the sentence about the day,
// temperature curve and precipitation per hour (bars in the color of its type), the four times of day and the day's values.
// Portrait, at least 4:5; whatever does not fit makes the image longer. Content from shareDay.ts.

const W = 1080;
const PAD = 72;
const CW = W - 2 * PAD;
const MIN_HEIGHT = 1350;
const FOOTER = 112;
const GLASS = 'rgba(255, 255, 255, 0.11)';
const RAIN_TEXT = '#bae6fd';
/** Bar color and name per type in the legend */
const PRECIP_STYLE: Record<PrecipFamily, { color: string; name: string }> = {
  liquid: { color: '#7dd3fc', name: t`Regen` },
  sleet: { color: '#c4b5fd', name: t`Schneeregen` },
  snow: { color: '#f1f5f9', name: t`Schnee` },
  freezing: { color: '#f9a8d4', name: t`Gefrierender Regen` },
  thunder: { color: '#fde047', name: t`Gewitter` },
};
const CLOUD_BAND = 460;

const SUMMARY = { first: 462, line: 50, size: 38 } as const;
const CURVE = { labelSpace: 64, height: 110, gap: 44, bars: 72, labels: 44, pad: 34 } as const;
const PARTS = { height: 248, gap: 16, icon: 80 } as const;
const FACTS = { height: 98, gap: 14, glyph: 36 } as const;
const GAP = 28;

interface Layout {
  summary: string[];
  curveTop: number;
  curveBottom: number;
  partsTop: number;
  factsTop: number;
  height: number;
}

function layout(ctx: Ctx, day: ShareDay): Layout {
  setFont(ctx, 500, SUMMARY.size);
  const summary = day.summary ? wrapText(ctx, day.summary, CW, 3) : [];
  const summaryBottom = summary.length ? SUMMARY.first + (summary.length - 1) * SUMMARY.line + 16 : 400;
  const curveTop = summaryBottom + 40;
  const curveBottom = day.hours.length
    ? curveTop + CURVE.pad + CURVE.labelSpace + CURVE.height + CURVE.gap + CURVE.bars + CURVE.labels
    : curveTop - GAP;
  const partsTop = curveBottom + GAP;
  const partsBottom = day.parts.length ? partsTop + PARTS.height : partsTop - GAP;
  const factsTop = partsBottom + GAP;
  const rows = Math.ceil(day.facts.length / 2);
  const factsBottom = factsTop + rows * FACTS.height + Math.max(0, rows - 1) * FACTS.gap;
  return { summary, curveTop, curveBottom, partsTop, factsTop, height: Math.max(MIN_HEIGHT, factsBottom + FOOTER) };
}

function drawHeader(ctx: Ctx, day: ShareDay, lines: string[], icon: HTMLImageElement | null) {
  withTextShadow(ctx, () => {
    ctx.textAlign = 'left';
    ctx.fillStyle = WHITE;
    ctx.fillText(fitText(ctx, day.place, 600, 76, CW, 44), PAD, 150);
    ctx.fillStyle = DIM;
    ctx.fillText(fitText(ctx, day.dateLine, 500, 36, CW, 28), PAD, 204);
  });
  if (icon) ctx.drawImage(icon, PAD - 10, 236, 150, 150);
  withTextShadow(ctx, () => {
    ctx.fillStyle = WHITE;
    ctx.fillText(fitText(ctx, day.range, 600, 112, CW - 170, 64), PAD + 160, 352);
    setFont(ctx, 500, SUMMARY.size);
    lines.forEach((line, i) => ctx.fillText(line, PAD, SUMMARY.first + i * SUMMARY.line));
  });
}

function drawCurve(ctx: Ctx, day: ShareDay, top: number, bottom: number) {
  const hours = day.hours;
  if (hours.length < 2) return;
  roundedRect(ctx, PAD, top, CW, bottom - top, 34);
  ctx.fillStyle = GLASS;
  ctx.fill();

  const left = PAD + 48;
  const right = W - PAD - 48;
  const curveTop = top + CURVE.pad + CURVE.labelSpace;
  const curveBottom = curveTop + CURVE.height;
  const barsTop = curveBottom + CURVE.gap;
  const barsBottom = barsTop + CURVE.bars;
  const px = (h: ShareDayHour) => lerp(left, right, h.x);
  const py = (h: ShareDayHour) => lerp(curveTop, curveBottom, clamp01(h.y));
  const path = d3Line<ShareDayHour>().x(px).y(py).curve(curveMonotoneX).context(ctx);

  // Past hours faded, the rest strong
  const firstFuture = hours.find((h) => !h.past);
  const split = firstFuture ? px(firstFuture) : right + 40;
  const drawLine = (from: number, to: number, alpha: number) => {
    if (to <= from) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(from, top, to - from, bottom - top);
    ctx.clip();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    path(hours);
    ctx.strokeStyle = WHITE;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  };
  drawLine(PAD, split, 0.4);
  drawLine(split, W - PAD, 1);

  // Precipitation per hour as bars in the color of its type, shared baseline
  const slot = (right - left) / 23;
  const wet = hours.some((h) => h.precipitation >= 0.05);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.fillRect(left - slot / 2, barsBottom, right - left + slot, 2);
  if (wet) {
    for (const hour of hours) {
      if (hour.precipitation < 0.05) continue;
      const height = Math.max(4, (hour.precipitation / day.rainScale) * CURVE.bars);
      ctx.save();
      ctx.globalAlpha = hour.past ? 0.4 : 0.9;
      roundedRect(ctx, px(hour) - slot * 0.32, barsBottom - height, slot * 0.64, height, 4);
      ctx.fillStyle = PRECIP_STYLE[hour.kind ?? 'liquid'].color;
      ctx.fill();
      ctx.restore();
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = RAIN_TEXT;
    setFont(ctx, 500, 24);
    ctx.fillText(t`bis ${formatDecimal(day.rainScale)} mm/h`, right, barsTop - 6);
    drawLegend(ctx, day.precipKinds, left, barsTop - 6);
  } else {
    ctx.textAlign = 'center';
    ctx.fillStyle = DIM;
    setFont(ctx, 500, 26);
    ctx.fillText(t`Kein Niederschlag erwartet`, (left + right) / 2, barsTop + CURVE.bars / 2 + 10);
  }

  ctx.textAlign = 'center';
  for (const hour of hours) {
    if (!hour.label) continue;
    const x = px(hour);
    const y = py(hour);
    ctx.save();
    if (hour.past) ctx.globalAlpha = 0.5;
    ctx.fillStyle = WHITE;
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fill();
    setFont(ctx, 600, 34);
    ctx.fillText(`${withMinus(Math.round(hour.temperature))}°`, x + 4, y - 24);
    ctx.fillStyle = DIM;
    setFont(ctx, 500, 26);
    ctx.fillText(hour.label, x, barsBottom + 38);
    ctx.restore();
  }
}

/** Color dots with names as soon as more than just rain falls */
function drawLegend(ctx: Ctx, kinds: PrecipFamily[], x: number, baseline: number) {
  if (kinds.length === 0 || (kinds.length === 1 && kinds[0] === 'liquid')) return;
  ctx.textAlign = 'left';
  setFont(ctx, 500, 24);
  let cursor = x;
  for (const kind of kinds) {
    const { color, name } = PRECIP_STYLE[kind];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cursor + 8, baseline - 8, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = RAIN_TEXT;
    ctx.fillText(name, cursor + 22, baseline);
    cursor += 22 + ctx.measureText(name).width + 22;
  }
}

function drawParts(ctx: Ctx, day: ShareDay, top: number, icons: Map<string, HTMLImageElement | null>) {
  const width = (CW - 3 * PARTS.gap) / 4;
  day.parts.forEach((part, k) => {
    const x = PAD + k * (width + PARTS.gap);
    const center = x + width / 2;
    roundedRect(ctx, x, top, width, PARTS.height, 30);
    ctx.fillStyle = GLASS;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = DIM;
    setFont(ctx, 500, 28);
    ctx.fillText(day.partLabels[k], center, top + 46);
    if (!part) {
      setFont(ctx, 500, 40);
      ctx.fillText('–', center, top + 150);
      return;
    }
    ctx.save();
    if (part.past) ctx.globalAlpha = 0.4;
    const icon = icons.get(part.icon);
    if (icon) ctx.drawImage(icon, center - PARTS.icon / 2, top + 58, PARTS.icon, PARTS.icon);
    ctx.fillStyle = WHITE;
    setFont(ctx, 600, 42);
    ctx.fillText(part.temperature, center, top + 182);
    // Rain risk and amount stacked
    ctx.fillStyle = RAIN_TEXT;
    setFont(ctx, 600, 26);
    const lines = [part.rain, part.amount].filter((line): line is string => line !== null);
    lines.forEach((line, k) => ctx.fillText(line, center, top + 212 + k * 28));
    ctx.restore();
  });
}

function drawFacts(ctx: Ctx, day: ShareDay, top: number) {
  const width = (CW - FACTS.gap) / 2;
  day.facts.forEach((fact, i) => {
    const x = PAD + (i % 2) * (width + FACTS.gap);
    const y = top + Math.floor(i / 2) * (FACTS.height + FACTS.gap);
    roundedRect(ctx, x, y, width, FACTS.height, 28);
    ctx.fillStyle = GLASS;
    ctx.fill();
    drawGlyph(ctx, fact.icon, x + 24, y + (FACTS.height - FACTS.glyph) / 2, FACTS.glyph, DIM);
    ctx.textAlign = 'left';
    ctx.fillStyle = DIM;
    ctx.fillText(fitText(ctx, fact.label, 500, 26, width - 100, 20), x + 78, y + 40);
    ctx.fillStyle = WHITE;
    ctx.fillText(fitText(ctx, fact.value, 600, 32, width - 100, 22), x + 78, y + 78);
  });
}

/** Draws the day and returns it as a JPEG along with its dimensions. */
export async function renderShareDay(day: ShareDay): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = MIN_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');

  const sources = [day.icon, ...day.parts.flatMap((p) => (p ? [p.icon] : []))];
  const [loaded] = await Promise.all([
    Promise.all([...new Set(sources)].map(async (src) => [src, await loadIcon(src)] as const)),
    loadShareFonts(),
  ]);
  const icons = new Map(loaded);

  // Measure first, then set the height: setting it resets the state of the context
  const { height } = layout(ctx, day);
  canvas.height = height;
  const box = layout(ctx, day);

  drawSkyGradient(ctx, day.sceneKey, W, height);
  drawCloudBand(ctx, day.sceneKey, day.clouds, W, CLOUD_BAND);
  ctx.textBaseline = 'alphabetic';
  drawHeader(ctx, day, box.summary, icons.get(day.icon) ?? null);
  if (day.hours.length) drawCurve(ctx, day, box.curveTop, box.curveBottom);
  if (day.parts.length) drawParts(ctx, day, box.partsTop, icons);
  drawFacts(ctx, day, box.factsTop);

  ctx.textAlign = 'center';
  ctx.fillStyle = DIM;
  ctx.fillText(fitText(ctx, `${day.source} · ${BRAND}`, 500, 28, CW, 22), W / 2, height - 52);

  return { blob: await canvasToJpeg(canvas), width: W, height };
}
