export type ConsensusPercentWeights = {
  auto: number;
  ecmwf: number;
  gfs: number;
};

export type ConsensusModelWeightFractions = {
  best_match: number;
  ecmwf_ifs: number;
  gfs_seamless: number;
};

const PERCENT_KEYS = ['auto', 'ecmwf', 'gfs'] as const;

export function consensusLocationKey(lat: number, lon: number): string {
  return `${lat.toFixed(2)}_${lon.toFixed(2)}`;
}

export function percentsToFractions(p: ConsensusPercentWeights): ConsensusModelWeightFractions {
  return {
    best_match: p.auto / 100,
    ecmwf_ifs: p.ecmwf / 100,
    gfs_seamless: p.gfs / 100,
  };
}

export function fractionsToPercents(w: ConsensusModelWeightFractions): ConsensusPercentWeights {
  const auto = Math.round(w.best_match * 100);
  const ecmwf = Math.round(w.ecmwf_ifs * 100);
  let gfs = Math.round(w.gfs_seamless * 100);
  const drift = auto + ecmwf + gfs - 100;
  gfs -= drift;
  return {
    auto,
    ecmwf,
    gfs: Math.max(0, Math.min(100, gfs)),
  };
}

/** Keep three integer percents summing to 100 when one slider moves. */
export function redistributePercents(
  current: ConsensusPercentWeights,
  changed: keyof ConsensusPercentWeights,
  newValue: number,
): ConsensusPercentWeights {
  const clamped = Math.max(0, Math.min(100, Math.round(newValue)));
  const others = PERCENT_KEYS.filter((k) => k !== changed);
  const remaining = 100 - clamped;
  const next: ConsensusPercentWeights = { ...current, [changed]: clamped };

  if (remaining === 0) {
    for (const k of others) next[k] = 0;
    return next;
  }

  const oldOthersSum = others.reduce((sum, k) => sum + current[k], 0);
  if (oldOthersSum <= 0) {
    const base = Math.floor(remaining / others.length);
    let leftover = remaining - base * others.length;
    for (const k of others) {
      next[k] = base + (leftover > 0 ? 1 : 0);
      if (leftover > 0) leftover -= 1;
    }
    return next;
  }

  const raw = others.map((k) => (remaining * current[k]) / oldOthersSum);
  const floors = raw.map(Math.floor);
  const fracs = raw.map((v, i) => ({ i, frac: v - floors[i] }));
  fracs.sort((a, b) => b.frac - a.frac);
  let leftover = remaining - floors.reduce((a, b) => a + b, 0);
  const result = [...floors];
  for (let i = 0; i < leftover; i++) {
    result[fracs[i].i] += 1;
  }
  others.forEach((k, i) => {
    next[k] = result[i];
  });
  return next;
}

export const CONSENSUS_SEGMENT_MIN_DAY = 1;
export const CONSENSUS_SEGMENT_UI_MAX_DAY = 14;
export const CONSENSUS_SEGMENT_MAX_DAY = 16;
export const CONSENSUS_MAX_SEGMENTS = 5;

export type ConsensusWeightSegmentPercents = {
  from: number;
  to: number;
  weights: ConsensusPercentWeights;
};

export type ConsensusWeightSegmentFractions = {
  from: number;
  to: number;
  weights: ConsensusModelWeightFractions;
};

export function legacyWeightsToSegments(
  weights: ConsensusPercentWeights,
): ConsensusWeightSegmentPercents[] {
  return [{ from: 1, to: CONSENSUS_SEGMENT_UI_MAX_DAY, weights: { ...weights } }];
}

export function percentsSegmentsToFractions(
  segments: ConsensusWeightSegmentPercents[],
): ConsensusWeightSegmentFractions[] {
  return segments.map((s) => ({
    from: s.from,
    to: s.to,
    weights: percentsToFractions(s.weights),
  }));
}

export function fractionsSegmentsToPercents(
  segments: ConsensusWeightSegmentFractions[],
): ConsensusWeightSegmentPercents[] {
  return segments.map((s) => ({
    from: s.from,
    to: s.to,
    weights: fractionsToPercents(s.weights),
  }));
}

/** Tag 1 = heute. `to >= 14` also covers AI days 15–16. */
export function segmentCoversDay(
  seg: { from: number; to: number },
  day1Based: number,
): boolean {
  if (day1Based >= seg.from && day1Based <= seg.to) return true;
  if (
    seg.to >= CONSENSUS_SEGMENT_UI_MAX_DAY &&
    day1Based > CONSENSUS_SEGMENT_UI_MAX_DAY &&
    day1Based <= CONSENSUS_SEGMENT_MAX_DAY &&
    day1Based >= seg.from
  ) {
    return true;
  }
  return false;
}

export function findSegmentForDay<T extends { from: number; to: number }>(
  segments: T[],
  day1Based: number,
): T | null {
  return segments.find((s) => segmentCoversDay(s, day1Based)) ?? null;
}

export function daysFullyCovered(
  segments: { from: number; to: number }[],
  maxDay = CONSENSUS_SEGMENT_UI_MAX_DAY,
): boolean {
  for (let d = 1; d <= maxDay; d++) {
    if (!findSegmentForDay(segments, d)) return false;
  }
  return true;
}

export function segmentsOverlap(segments: { from: number; to: number }[]): boolean {
  const sorted = [...segments].sort((a, b) => a.from - b.from);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].from <= sorted[i - 1].to) return true;
  }
  return false;
}

export function firstUncoveredRange(
  segments: { from: number; to: number }[],
  maxDay = CONSENSUS_SEGMENT_UI_MAX_DAY,
): { from: number; to: number } | null {
  let start = -1;
  for (let d = 1; d <= maxDay; d++) {
    const covered = findSegmentForDay(segments, d) != null;
    if (!covered) {
      if (start < 0) start = d;
    } else if (start > 0) {
      return { from: start, to: d - 1 };
    }
  }
  if (start > 0) return { from: start, to: maxDay };
  return null;
}

export function addWeightSegment(
  segments: ConsensusWeightSegmentPercents[],
  defaultWeights: ConsensusPercentWeights,
): ConsensusWeightSegmentPercents[] {
  if (segments.length >= CONSENSUS_MAX_SEGMENTS) return segments;

  const gap = firstUncoveredRange(segments);
  if (gap) {
    return [...segments, { ...gap, weights: { ...defaultWeights } }].sort(
      (a, b) => a.from - b.from,
    );
  }

  let longestIdx = 0;
  let longestSpan = 0;
  segments.forEach((s, i) => {
    const span = s.to - s.from + 1;
    if (span > longestSpan) {
      longestSpan = span;
      longestIdx = i;
    }
  });
  if (longestSpan < 2) return segments;

  const target = segments[longestIdx];
  const mid = target.from + Math.floor(longestSpan / 2) - 1;
  const first: ConsensusWeightSegmentPercents = {
    ...target,
    to: mid,
    weights: { ...target.weights },
  };
  const second: ConsensusWeightSegmentPercents = {
    from: mid + 1,
    to: target.to,
    weights: { ...target.weights },
  };
  const next = [...segments];
  next.splice(longestIdx, 1, first, second);
  return next.sort((a, b) => a.from - b.from);
}

export function clampSegmentDays(
  segments: ConsensusWeightSegmentPercents[],
  index: number,
  from: number,
  to: number,
  maxDay = CONSENSUS_SEGMENT_UI_MAX_DAY,
): ConsensusWeightSegmentPercents {
  let f = Math.max(CONSENSUS_SEGMENT_MIN_DAY, Math.min(maxDay, Math.round(from)));
  let t = Math.max(CONSENSUS_SEGMENT_MIN_DAY, Math.min(maxDay, Math.round(to)));
  if (f > t) {
    const swap = f;
    f = t;
    t = swap;
  }
  for (let i = 0; i < segments.length; i++) {
    if (i === index) continue;
    const o = segments[i];
    if (f <= o.to && t >= o.from) {
      if (f < o.from) t = Math.min(t, o.from - 1);
      else f = Math.max(f, o.to + 1);
    }
  }
  if (f > t) return segments[index];
  return { ...segments[index], from: f, to: t };
}

export function consensusSegmentsCacheKey(
  segments?: ConsensusWeightSegmentFractions[] | ConsensusWeightSegmentPercents[],
): string {
  if (!segments?.length) return 'std';
  return segments
    .map((s) => {
      const w = 'best_match' in s.weights
        ? fractionsToPercents(s.weights as ConsensusModelWeightFractions)
        : (s.weights as ConsensusPercentWeights);
      return `${s.from}-${s.to}-${w.auto}_${w.ecmwf}_${w.gfs}`;
    })
    .join('|');
}
