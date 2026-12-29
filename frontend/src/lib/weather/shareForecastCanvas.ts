import { t } from '@lingui/core/macro';
import type { IconName } from '../icons/glyphs';
import type { ShareForecast, ShareForecastDay, ShareForecastNote, ShareForecastPage } from './shareForecast';
import {
  BRAND,
  canvasToJpeg,
  DIM,
  drawCloudBand,
  drawGlyph,
  drawSkyGradient,
  fitText,
  loadIcon,
  loadShareFonts,
  roundedRect,
  setFont,
  WHITE,
  withTextShadow,
  wrapText,
  type Ctx,
} from './shareCanvasKit';

// Draws the forecast for sharing: sky according to the prevailing weather, place, period,
// a sentence about the rain and short notes, below them three detailed days (portrait 4:5),
// a grid with times of day or a compact list with temperature bars (both as a story
// in 9:16 format). A grid shows at most one week, 14 days become two images. If the
// text gets longer, the image grows downward instead of cutting off lines. Content comes from
// shareForecast.ts.

const W = 1080;
const PAD = 72;
const CW = W - 2 * PAD;
const MIN_HEIGHT = { detail: 1350, grid: 1920, list: 1920 } as const;
/** Space below the content for source and brand */
const FOOTER = 112;
const GLASS = 'rgba(255, 255, 255, 0.11)';
const RAIN = '#bae6fd';
const STAR = '#fcd34d';
const CLOUD_BAND = 460;
/** Days on which the models disagree are toned down */
const UNCERTAIN_ALPHA = 0.72;
const DIVIDER = 64;

const NOTE_COLORS: Partial<Record<IconName, string>> = {
  star: STAR,
  lightning: '#fde047',
  'thermometer-cold': '#93c5fd',
  'thermometer-hot': '#fdba74',
  snowflake: '#e0f2fe',
};

export interface RenderedForecast {
  blob: Blob;
  width: number;
  height: number;
}

type Icons = Map<string, HTMLImageElement | null>;

/** One image: values of the page with what applies to all pages */
type View = ShareForecastPage & Pick<ShareForecast, 'place' | 'partLabels' | 'source' | 'layout'>;

// ---- Header: place, period, sentence about the rain, notes ----

const HEADLINE = { first: 292, line: 58, size: 46 } as const;
const PILL = { height: 64, padX: 22, glyph: 34, gap: 14, font: 32 } as const;

interface PlacedNote {
  note: ShareForecastNote;
  text: string;
  x: number;
  y: number;
  width: number;
}

interface HeaderLayout {
  lines: string[];
  notes: PlacedNote[];
  bottom: number;
}

function layoutHeader(ctx: Ctx, view: View): HeaderLayout {
  setFont(ctx, 600, HEADLINE.size);
  const lines = wrapText(ctx, view.headline, CW, 3);
  const lastBaseline = HEADLINE.first + (lines.length - 1) * HEADLINE.line;

  const notes: PlacedNote[] = [];
  let x = PAD;
  let y = lastBaseline + 38;
  for (const note of view.notes) {
    const maxText = CW - 2 * PILL.padX - PILL.glyph - 12;
    const text = fitText(ctx, note.text, 500, PILL.font, maxText, 26);
    setFont(ctx, 500, PILL.font);
    const width = 2 * PILL.padX + PILL.glyph + 12 + ctx.measureText(text).width;
    if (x > PAD && x + width > W - PAD) {
      x = PAD;
      y += PILL.height + PILL.gap;
    }
    notes.push({ note, text, x, y, width });
    x += width + PILL.gap;
  }
  const bottom = notes.length ? y + PILL.height : lastBaseline + 16;
  return { lines, notes, bottom };
}

function drawHeader(ctx: Ctx, view: View, header: HeaderLayout) {
  withTextShadow(ctx, () => {
    ctx.textAlign = 'left';
    ctx.fillStyle = WHITE;
    ctx.fillText(fitText(ctx, view.place, 600, 76, CW, 44), PAD, 150);
    ctx.fillStyle = DIM;
    ctx.fillText(fitText(ctx, view.periodLine, 500, 36, CW, 28), PAD, 204);
    ctx.fillStyle = WHITE;
    setFont(ctx, 600, HEADLINE.size);
    header.lines.forEach((line, i) => ctx.fillText(line, PAD, HEADLINE.first + i * HEADLINE.line));
  });

  for (const { note, text, x, y, width } of header.notes) {
    roundedRect(ctx, x, y, width, PILL.height, PILL.height / 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    drawGlyph(ctx, note.icon, x + PILL.padX, y + (PILL.height - PILL.glyph) / 2, PILL.glyph, NOTE_COLORS[note.icon] ?? WHITE);
    ctx.fillStyle = WHITE;
    setFont(ctx, 500, PILL.font);
    ctx.textAlign = 'left';
    ctx.fillText(text, x + PILL.padX + PILL.glyph + 12, y + PILL.height / 2 + 11);
  }
}

function drawFooter(ctx: Ctx, view: View, height: number) {
  ctx.textAlign = 'center';
  ctx.fillStyle = DIM;
  ctx.fillText(fitText(ctx, `${view.source} · ${BRAND}`, 500, 28, CW, 22), W / 2, height - 52);
}

/** Dashed line with a note, from here on the models disagree; `inset` moves it in from the edge */
function drawUncertainDivider(ctx: Ctx, y: number, inset = 0) {
  const label = t`Ab hier sind sich die Wettermodelle uneinig`;
  const left = PAD + inset;
  const right = W - PAD - inset;
  drawGlyph(ctx, 'info', left + 4, y + 16, 30, DIM);
  ctx.textAlign = 'left';
  ctx.fillStyle = DIM;
  setFont(ctx, 500, 28);
  ctx.fillText(label, left + 44, y + 41);
  const start = left + 44 + ctx.measureText(label).width + 18;
  if (start < right - 40) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    ctx.moveTo(start, y + 31);
    ctx.lineTo(right, y + 31);
    ctx.stroke();
    ctx.restore();
  }
}

function drawIcon(ctx: Ctx, icons: Icons, src: string, x: number, y: number, size: number) {
  const image = icons.get(src);
  if (image) ctx.drawImage(image, x, y, size, size);
}

function drawRainText(ctx: Ctx, text: string, x: number, baseline: number, size: number) {
  ctx.fillStyle = RAIN;
  setFont(ctx, 600, size);
  ctx.fillText(text, x, baseline);
}

/** "Regen 40 % · nur Tageswerte" for days on which the hourly values are missing */
function dailyOnlyText(day: ShareForecastDay): string {
  const rain = day.rain ? `${day.precipLabel} ${day.rain}` : t`trocken`;
  return t`${rain} · nur Tageswerte`;
}

// ---- 7 days: grid with times of day ----

const GRID = { label: 200, gap: 14, minRow: 140, maxRow: 180, radius: 30, icon: 64 } as const;

function gridLayout(view: View, header: HeaderLayout) {
  const labelsY = header.bottom + 58;
  const rowsTop = labelsY + 26;
  const n = Math.max(1, view.days.length);
  const extra = view.uncertainFrom !== null ? DIVIDER : 0;
  const free = MIN_HEIGHT.grid - FOOTER - rowsTop - extra - GRID.gap * (n - 1);
  const rowH = Math.floor(Math.min(GRID.maxRow, Math.max(GRID.minRow, free / n)));
  const height = Math.max(MIN_HEIGHT.grid, rowsTop + n * rowH + GRID.gap * (n - 1) + extra + FOOTER);
  return { labelsY, rowsTop, rowH, height };
}

function drawGrid(ctx: Ctx, view: View, header: HeaderLayout, icons: Icons) {
  const { labelsY, rowsTop, rowH } = gridLayout(view, header);
  const cellsX = PAD + GRID.label;
  const cellW = (CW - GRID.label - 12) / 4;

  ctx.textAlign = 'center';
  ctx.fillStyle = DIM;
  setFont(ctx, 500, 28);
  view.partLabels.forEach((label, k) => ctx.fillText(label, cellsX + k * cellW + cellW / 2, labelsY));

  let y = rowsTop;
  view.days.forEach((day, i) => {
    if (i === view.uncertainFrom) {
      // At the very top (second image entirely uncertain) do not move into the column headers
      drawUncertainDivider(ctx, i === 0 ? y - 4 : y - GRID.gap);
      y += DIVIDER;
    }
    ctx.save();
    if (view.uncertainFrom !== null && i >= view.uncertainFrom) ctx.globalAlpha = UNCERTAIN_ALPHA;

    roundedRect(ctx, PAD, y, CW, rowH, GRID.radius);
    ctx.fillStyle = GLASS;
    ctx.fill();
    const mid = y + rowH / 2;

    ctx.textAlign = 'left';
    ctx.fillStyle = WHITE;
    // With a daily amount, name and span move up
    const shift = day.amount ? 14 : 0;
    // Room for the star only where there is one: "Tomorrow" needs all it can get
    const label = fitText(ctx, day.label, 600, 40, GRID.label - (day.best ? 70 : 36), 24);
    ctx.fillText(label, PAD + 28, mid - 6 - shift);
    if (day.best) drawGlyph(ctx, 'star', PAD + 28 + ctx.measureText(label).width + 10, mid - 40 - shift, 30, STAR);
    ctx.fillStyle = DIM;
    ctx.fillText(fitText(ctx, day.range, 500, 30, GRID.label - 36, 22), PAD + 28, mid + 36 - 2 * shift);
    if (day.amount) {
      drawGlyph(ctx, 'drop', PAD + 26, mid + 32, 24, RAIN);
      drawRainText(ctx, day.amount, PAD + 54, mid + 52, 24);
    }

    if (day.parts.length === 0) {
      drawIcon(ctx, icons, day.icon, cellsX + 8, mid - GRID.icon / 2, GRID.icon);
      ctx.fillStyle = DIM;
      ctx.fillText(fitText(ctx, dailyOnlyText(day), 500, 30, CW - GRID.label - 100, 24), cellsX + 88, mid + 10);
    }
    day.parts.forEach((part, k) => {
      const x = cellsX + k * cellW;
      if (!part) {
        ctx.textAlign = 'center';
        ctx.fillStyle = DIM;
        setFont(ctx, 500, 36);
        ctx.fillText('–', x + cellW / 2, mid + 12);
        return;
      }
      ctx.save();
      if (part.past) ctx.globalAlpha *= 0.38;
      drawIcon(ctx, icons, part.icon, x + 6, mid - GRID.icon / 2, GRID.icon);
      ctx.textAlign = 'left';
      ctx.fillStyle = WHITE;
      setFont(ctx, 600, 38);
      // Below the temperature rain risk and amount, depending on what there is
      const lines = [part.rain, part.amount].filter((line): line is string => line !== null);
      ctx.fillText(part.temperature, x + 80, lines.length === 2 ? mid - 10 : lines.length ? mid + 2 : mid + 13);
      if (lines.length === 2) {
        drawRainText(ctx, lines[0], x + 80, mid + 20, 24);
        drawRainText(ctx, lines[1], x + 80, mid + 46, 24);
      } else if (lines.length) {
        drawRainText(ctx, lines[0], x + 80, mid + 36, 26);
      }
      ctx.restore();
    });
    ctx.restore();
    y += rowH + GRID.gap;
  });
}

// ---- 14 days: list with temperature bars ----

const LIST = { minRow: 76, maxRow: 100, pad: 10, radius: 36, icon: 60 } as const;

function listLayout(view: View, header: HeaderLayout) {
  const panelTop = header.bottom + 44;
  const n = Math.max(1, view.days.length);
  const extra = view.uncertainFrom !== null ? DIVIDER : 0;
  const free = MIN_HEIGHT.list - FOOTER - panelTop - 2 * LIST.pad - extra;
  const rowH = Math.floor(Math.min(LIST.maxRow, Math.max(LIST.minRow, free / n)));
  const panelH = 2 * LIST.pad + n * rowH + extra;
  const height = Math.max(MIN_HEIGHT.list, panelTop + panelH + FOOTER);
  return { panelTop, panelH, rowH, height };
}

function drawList(ctx: Ctx, view: View, header: HeaderLayout, icons: Icons) {
  const { panelTop, panelH, rowH } = listLayout(view, header);
  roundedRect(ctx, PAD, panelTop, CW, panelH, LIST.radius);
  ctx.fillStyle = GLASS;
  ctx.fill();

  const iconX = PAD + 160;
  const rainX = PAD + 236;
  const lowRight = PAD + 440;
  const barL = PAD + 460;
  const barR = W - PAD - 110;
  const highX = W - PAD - 90;

  let y = panelTop + LIST.pad;
  view.days.forEach((day, i) => {
    if (i === view.uncertainFrom) {
      drawUncertainDivider(ctx, y, 24);
      y += DIVIDER;
    } else if (i > 0) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(PAD + 24, y, CW - 48, 2);
    }
    ctx.save();
    if (view.uncertainFrom !== null && i >= view.uncertainFrom) ctx.globalAlpha = UNCERTAIN_ALPHA;
    const mid = y + rowH / 2;

    ctx.textAlign = 'left';
    ctx.fillStyle = WHITE;
    ctx.fillText(fitText(ctx, day.label, 600, 36, iconX - PAD - 36, 26), PAD + 28, mid - 2);
    ctx.fillStyle = DIM;
    setFont(ctx, 500, 24);
    ctx.fillText(day.dateLabel, PAD + 28, mid + 28);

    drawIcon(ctx, icons, day.icon, iconX, mid - LIST.icon / 2, LIST.icon);
    if (day.best) drawGlyph(ctx, 'star', iconX + LIST.icon - 18, mid - LIST.icon / 2 - 6, 26, STAR);

    if (day.rain || day.amount) {
      // Risk and amount stacked, otherwise the single one centered
      const both = Boolean(day.rain && day.amount);
      drawGlyph(ctx, 'drop', rainX, (both ? mid - 26 : mid - 14), 26, RAIN);
      if (day.rain) drawRainText(ctx, day.rain, rainX + 30, both ? mid - 2 : mid + 10, 28);
      if (day.amount) drawRainText(ctx, day.amount, rainX + 30, both ? mid + 26 : mid + 10, both ? 22 : 26);
    }

    setFont(ctx, 500, 34);
    if (day.low) {
      ctx.textAlign = 'right';
      ctx.fillStyle = DIM;
      ctx.fillText(day.low, lowRight, mid + 12);
    }

    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    roundedRect(ctx, barL, mid - 7, barR - barL, 14, 7);
    ctx.fill();
    if (day.bar) {
      const from = barL + day.bar.from * (barR - barL);
      const to = Math.max(from + 14, barL + day.bar.to * (barR - barL));
      const gradient = ctx.createLinearGradient(from, 0, to, 0);
      gradient.addColorStop(0, day.bar.colorLow);
      gradient.addColorStop(1, day.bar.colorHigh);
      roundedRect(ctx, from, mid - 7, Math.min(to, barR) - from, 14, 7);
      ctx.fillStyle = gradient;
      ctx.fill();
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = WHITE;
    setFont(ctx, 600, 34);
    ctx.fillText(day.high, highX, mid + 12);
    ctx.restore();
    y += rowH;
  });
}

// ---- 3 days: detailed cards ----

const DETAIL = { cardH: 268, gap: 20, radius: 34, icon: 64, factsSize: 30, factsLine: 38, factsY: 244 } as const;

/** Values below the times of day, with a long course ("erst Regen, ab Mittag …") in two lines */
function detailFacts(ctx: Ctx, day: ShareForecastDay): string[] {
  setFont(ctx, 500, DETAIL.factsSize);
  return wrapText(ctx, day.facts.join(' · '), CW - 64, 2);
}

function detailLayout(ctx: Ctx, view: View, header: HeaderLayout) {
  const cardsTop = header.bottom + 40;
  const facts = view.days.map((day) => detailFacts(ctx, day));
  const heights = facts.map((lines) => DETAIL.cardH + Math.max(0, lines.length - 1) * DETAIL.factsLine);
  const cardsHeight = heights.reduce((sum, h) => sum + h, 0) + Math.max(0, heights.length - 1) * DETAIL.gap;
  const height = Math.max(MIN_HEIGHT.detail, cardsTop + cardsHeight + FOOTER);
  return { cardsTop, facts, heights, height };
}

function drawDetail(ctx: Ctx, view: View, header: HeaderLayout, icons: Icons) {
  const { cardsTop, facts, heights } = detailLayout(ctx, view, header);
  const cellW = (CW - 32) / 4;

  let y = cardsTop;
  view.days.forEach((day, i) => {
    if (i > 0) y += heights[i - 1] + DETAIL.gap;
    ctx.save();
    if (view.uncertainFrom !== null && i >= view.uncertainFrom) ctx.globalAlpha = UNCERTAIN_ALPHA;
    roundedRect(ctx, PAD, y, CW, heights[i], DETAIL.radius);
    ctx.fillStyle = GLASS;
    ctx.fill();

    ctx.textAlign = 'right';
    ctx.fillStyle = WHITE;
    setFont(ctx, 600, 44);
    ctx.fillText(day.range, W - PAD - 32, y + 60);
    const rangeWidth = ctx.measureText(day.range).width;

    ctx.textAlign = 'left';
    const label = fitText(ctx, day.longLabel, 600, 44, CW - 64 - rangeWidth - 140, 30);
    ctx.fillText(label, PAD + 32, y + 60);
    const labelWidth = ctx.measureText(label).width;
    ctx.fillStyle = DIM;
    setFont(ctx, 500, 30);
    ctx.fillText(day.dateLabel, PAD + 32 + labelWidth + 14, y + 60);

    if (day.parts.length === 0) {
      drawIcon(ctx, icons, day.icon, PAD + 28, y + 92, 88);
      ctx.fillStyle = DIM;
      setFont(ctx, 500, 30);
      ctx.fillText(fitText(ctx, dailyOnlyText(day), 500, 30, CW - 160, 24), PAD + 136, y + 148);
    }
    day.parts.forEach((part, k) => {
      const center = PAD + 16 + k * cellW + cellW / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = DIM;
      setFont(ctx, 500, 26);
      ctx.fillText(view.partLabels[k], center, y + 106);
      if (!part) {
        setFont(ctx, 500, 36);
        ctx.fillText('–', center, y + 166);
        return;
      }
      ctx.save();
      if (part.past) ctx.globalAlpha *= 0.38;
      drawIcon(ctx, icons, part.icon, center - DETAIL.icon - 4, y + 122, DETAIL.icon);
      ctx.textAlign = 'left';
      ctx.fillStyle = WHITE;
      setFont(ctx, 600, 38);
      const lines = [part.rain, part.amount].filter((line): line is string => line !== null);
      ctx.fillText(part.temperature, center + 6, lines.length === 2 ? y + 152 : lines.length ? y + 158 : y + 168);
      if (lines.length === 2) {
        drawRainText(ctx, lines[0], center + 6, y + 180, 24);
        drawRainText(ctx, lines[1], center + 6, y + 206, 24);
      } else if (lines.length) {
        drawRainText(ctx, lines[0], center + 6, y + 188, 24);
      }
      ctx.restore();
    });

    ctx.textAlign = 'left';
    ctx.fillStyle = DIM;
    setFont(ctx, 500, DETAIL.factsSize);
    facts[i].forEach((line, k) => ctx.fillText(line, PAD + 32, y + DETAIL.factsY + k * DETAIL.factsLine));
    ctx.restore();
  });
}

// ---- Image ----

function contentHeight(ctx: Ctx, view: View, header: HeaderLayout): number {
  if (view.layout === 'grid') return gridLayout(view, header).height;
  if (view.layout === 'list') return listLayout(view, header).height;
  return detailLayout(ctx, view, header).height;
}

async function loadIcons(forecast: ShareForecast): Promise<Icons> {
  const sources = new Set<string>();
  for (const day of forecast.days) {
    sources.add(day.icon);
    for (const part of day.parts) if (part) sources.add(part.icon);
  }
  const entries = await Promise.all([...sources].map(async (src) => [src, await loadIcon(src)] as const));
  return new Map(entries);
}

/** Draws one page of the forecast and returns it as a JPEG along with its dimensions. */
async function renderPage(forecast: ShareForecast, page: ShareForecastPage, icons: Icons): Promise<RenderedForecast> {
  const view: View = {
    ...page,
    place: forecast.place,
    partLabels: forecast.partLabels,
    source: forecast.source,
    layout: forecast.layout,
  };
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = MIN_HEIGHT[view.layout];
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');

  // Measure first, then set the height: setting it resets the state of the context
  const height = contentHeight(ctx, view, layoutHeader(ctx, view));
  canvas.height = height;
  const header = layoutHeader(ctx, view);

  drawSkyGradient(ctx, forecast.sceneKey, W, height);
  drawCloudBand(ctx, forecast.sceneKey, forecast.clouds, W, CLOUD_BAND);
  ctx.textBaseline = 'alphabetic';
  drawHeader(ctx, view, header);
  if (view.layout === 'grid') drawGrid(ctx, view, header, icons);
  else if (view.layout === 'list') drawList(ctx, view, header, icons);
  else drawDetail(ctx, view, header, icons);
  drawFooter(ctx, view, height);

  return { blob: await canvasToJpeg(canvas), width: W, height };
}

/** Draws all images of the forecast, usually one, two for 14 days with times of day. */
export async function renderShareForecast(forecast: ShareForecast): Promise<RenderedForecast[]> {
  const [icons] = await Promise.all([loadIcons(forecast), loadShareFonts()]);
  const images: RenderedForecast[] = [];
  for (const page of forecast.pages) images.push(await renderPage(forecast, page, icons));
  return images;
}
