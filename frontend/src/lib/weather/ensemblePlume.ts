import { meanIgnoringMissing } from './ensembleMath';

/**
 * Helpers for the ensemble plume chart (EnsemblePlume.tsx), drawn like the classic
 * ECMWF plume charts: one coloured line per run, main run and mean on top, precipitation
 * as six-hour sums below.
 */

const HOUR = 3600;
export const PRECIP_BLOCK_SECONDS = 6 * HOUR;
const MEMBER_HUE_STEPS = 20;

/**
 * Line colour of a perturbed run: twenty steps from blue over green and yellow to red,
 * then the steps repeat. The colour means nothing, it only helps to follow one run.
 */
export function memberColor(index: number): string {
  const step = ((index % MEMBER_HUE_STEPS) + MEMBER_HUE_STEPS) % MEMBER_HUE_STEPS;
  const hue = Math.round(225 - (225 * step) / (MEMBER_HUE_STEPS - 1));
  return `hsl(${hue} 80% 56%)`;
}

/** CSS gradient over all member colours, for the legend swatch. */
export function memberColorGradient(): string {
  const stops = Array.from({ length: MEMBER_HUE_STEPS }, (_, i) => memberColor(i));
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

/** Mean per time step over all runs; null where no run has a value. */
export function meanSeries(runs: readonly (number | null)[][]): (number | null)[] {
  const len = runs.reduce((n, run) => Math.max(n, run.length), 0);
  return Array.from({ length: len }, (_, i) => meanIgnoringMissing(runs.map((run) => run[i])));
}

/** Lowest, highest and mean value of all runs at one time step. */
export function columnStats(
  runs: readonly (number | null)[][],
  i: number,
): { min: number; max: number; mean: number } | null {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  for (const run of runs) {
    const v = run[i];
    if (v == null || !Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    count++;
  }
  return count === 0 ? null : { min, max, mean: sum / count };
}

export interface PrecipBlocks {
  /** Middle of each block, Unix seconds */
  time: number[];
  /** Sum per run and block; null when an hour of the block is missing for that run */
  runs: (number | null)[][];
}

function blockKey(t: number): number {
  // An hourly value covers the hour up to its timestamp: 01 to 06 UTC make the 00-06 block
  return Math.floor((t - HOUR) / PRECIP_BLOCK_SECONDS);
}

/**
 * Sums hourly precipitation into six-hour blocks on the model's own steps (00, 06, 12 and
 * 18 UTC). Beyond day 6 ECMWF only has six-hourly steps, so finer bars would only show the
 * sum spread evenly. Blocks the data covers only partly (start and end) are left out.
 */
export function sixHourPrecip(time: readonly number[], runs: readonly (number | null)[][]): PrecipBlocks {
  const blocks: { key: number; idx: number[] }[] = [];
  for (let i = 0; i < time.length; i++) {
    const key = blockKey(time[i]);
    const last = blocks[blocks.length - 1];
    if (last && last.key === key) last.idx.push(i);
    else blocks.push({ key, idx: [i] });
  }
  const full = blocks.filter((b) => b.idx.length === PRECIP_BLOCK_SECONDS / HOUR);
  return {
    time: full.map((b) => b.key * PRECIP_BLOCK_SECONDS + PRECIP_BLOCK_SECONDS / 2),
    runs: runs.map((run) =>
      full.map((b) => {
        let sum = 0;
        for (const i of b.idx) {
          const v = run[i];
          if (v == null || !Number.isFinite(v)) return null;
          sum += v;
        }
        return sum;
      }),
    ),
  };
}

/** Index of the block holding the hour that ends at `t` (Unix seconds), or -1. */
export function precipBlockAt(blocks: PrecipBlocks, t: number): number {
  return blocks.time.indexOf(blockKey(t) * PRECIP_BLOCK_SECONDS + PRECIP_BLOCK_SECONDS / 2);
}
