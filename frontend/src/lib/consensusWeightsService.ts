import { t } from '@lingui/core/macro';
import { get, writable } from './store';
import { config } from './config';
import { authService } from './authService';
import { afterBackendWake } from './net/backendWake';
import { toast } from './ui/toast';
import { WeatherService, type ConsensusWeightSource, type FetchConsensusOptions } from './weatherService';
import {
  addWeightSegment,
  clampSegmentDays,
  consensusLocationKey,
  consensusSegmentsCacheKey,
  fractionsToPercents,
  legacyWeightsToSegments,
  percentsSegmentsToFractions,
  percentsToFractions,
  redistributePercents,
  type ConsensusPercentWeights,
  type ConsensusWeightSegmentPercents,
} from './weather/consensusWeightMath';

export {
  addWeightSegment,
  clampSegmentDays,
  consensusLocationKey,
  fractionsToPercents,
  percentsToFractions,
  redistributePercents,
  type ConsensusPercentWeights,
  type ConsensusWeightSegmentPercents,
};

export type ConsensusWeightsApiResponse = {
  mode: ConsensusWeightSource;
  weights?: ConsensusPercentWeights;
  segments?: ConsensusWeightSegmentPercents[];
  location_name?: string;
};

export type ConsensusWeightsState = {
  locationKey: string | null;
  lat: number | null;
  lon: number | null;
  locationName: string;
  elevation: number | undefined;
  mode: ConsensusWeightSource;
  segments: ConsensusWeightSegmentPercents[] | null;
  ready: boolean;
  saving: boolean;
};

const initialState = (): ConsensusWeightsState => ({
  locationKey: null,
  lat: null,
  lon: null,
  locationName: '',
  elevation: undefined,
  mode: 'standard',
  segments: null,
  ready: false,
  saving: false,
});

export const consensusWeightsStore = writable<ConsensusWeightsState>(initialState());

export const CONSENSUS_RECOMPUTE_DEBOUNCE_MS = 180;

function segmentsFromApi(res: ConsensusWeightsApiResponse): ConsensusWeightSegmentPercents[] | null {
  if (res.mode !== 'custom') return null;
  if (res.segments && res.segments.length > 0) return res.segments;
  if (res.weights) return legacyWeightsToSegments(res.weights);
  return null;
}

export function consensusFetchOptionsFromStore(
  extra?: { days?: number; force?: boolean },
): FetchConsensusOptions {
  const state = get(consensusWeightsStore);
  const weightSegments =
    state.mode === 'custom' && state.segments?.length
      ? percentsSegmentsToFractions(state.segments)
      : undefined;
  return { ...extra, weightSegments };
}

export function storeWeightFingerprint(state: ConsensusWeightsState): string {
  if (state.mode === 'custom' && state.segments?.length) {
    return consensusSegmentsCacheKey(state.segments);
  }
  return 'std';
}

/** After that the default weighting applies, so the daily consensus does not get stuck. */
export const CONSENSUS_WEIGHTS_TIMEOUT_MS = 8000;

export async function apiGet(lat: number, lon: number): Promise<ConsensusWeightsApiResponse> {
  const params = new URLSearchParams({
    lat: lat.toFixed(2),
    lon: lon.toFixed(2),
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONSENSUS_WEIGHTS_TIMEOUT_MS);
  try {
    const response = await fetch(`${config.apiBaseUrl}/weather/consensus-weights?${params}`, {
      headers: authService.getAuthHeaders(),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(t`Konsens-Gewichtung konnte nicht geladen werden`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function apiPut(
  lat: number,
  lon: number,
  locationName: string,
  segments: ConsensusWeightSegmentPercents[],
): Promise<ConsensusWeightsApiResponse> {
  const response = await fetch(`${config.apiBaseUrl}/weather/consensus-weights`, {
    method: 'PUT',
    headers: authService.getAuthHeaders(),
    body: JSON.stringify({
      lat: Number(lat.toFixed(2)),
      lon: Number(lon.toFixed(2)),
      location_name: locationName,
      segments,
    }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || t`Konsens-Gewichtung konnte nicht gespeichert werden`);
  }
  return response.json();
}

async function apiDelete(lat: number, lon: number): Promise<void> {
  const params = new URLSearchParams({
    lat: lat.toFixed(2),
    lon: lon.toFixed(2),
  });
  const response = await fetch(`${config.apiBaseUrl}/weather/consensus-weights?${params}`, {
    method: 'DELETE',
    headers: authService.getAuthHeaders(),
  });
  if (!response.ok) {
    throw new Error(t`Konsens-Gewichtung konnte nicht zurückgesetzt werden`);
  }
}

let loadGeneration = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function defaultPercentWeights(lat: number, lon: number, elevation?: number): ConsensusPercentWeights {
  return fractionsToPercents(WeatherService.getConsensusDefaults(lat, lon, elevation).weights);
}

export async function loadConsensusWeightsForLocation(
  lat: number,
  lon: number,
  locationName: string,
  elevation?: number,
): Promise<void> {
  const key = consensusLocationKey(lat, lon);
  const current = get(consensusWeightsStore);
  if (current.locationKey === key && current.ready) {
    if (current.locationName !== locationName || current.elevation !== elevation) {
      consensusWeightsStore.update((s) => ({ ...s, locationName, elevation, lat, lon }));
    }
    return;
  }

  // A pending save belongs to the old place: run it immediately instead of discarding it
  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    void persistCustomWeights(current);
  }

  const gen = ++loadGeneration;
  consensusWeightsStore.set({
    ...initialState(),
    locationKey: key,
    lat,
    lon,
    locationName,
    elevation,
    ready: false,
  });

  try {
    // If the backend is asleep, the 8 seconds would run out, and custom weights would count as "none"
    const res = await afterBackendWake(() => apiGet(lat, lon));
    if (gen !== loadGeneration) return;
    const segments = segmentsFromApi(res);
    if (segments) {
      consensusWeightsStore.set({
        locationKey: key,
        lat,
        lon,
        locationName,
        elevation,
        mode: 'custom',
        segments,
        ready: true,
        saving: false,
      });
      return;
    }
    consensusWeightsStore.set({
      locationKey: key,
      lat,
      lon,
      locationName,
      elevation,
      mode: 'standard',
      segments: null,
      ready: true,
      saving: false,
    });
  } catch (e) {
    console.warn('Failed to load consensus weights, using standard', e);
    if (gen !== loadGeneration) return;
    consensusWeightsStore.update((s) => ({
      ...s,
      mode: 'standard',
      segments: null,
      ready: true,
      saving: false,
    }));
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void persistCustomWeights(get(consensusWeightsStore));
  }, 400);
}

/** Saves the passed state; only set `saving` while the store still shows this place. */
async function persistCustomWeights(state: ConsensusWeightsState) {
  if (state.mode !== 'custom' || !state.segments?.length || state.lat == null || state.lon == null) {
    return;
  }
  const setSaving = (saving: boolean) =>
    consensusWeightsStore.update((s) => (s.locationKey === state.locationKey ? { ...s, saving } : s));
  setSaving(true);
  try {
    await apiPut(state.lat, state.lon, state.locationName, state.segments);
  } catch (e) {
    console.error('Failed to save consensus weights', e);
    toast.error(t`Konsens-Gewichtung konnte nicht gespeichert werden`, 4000);
  } finally {
    setSaving(false);
  }
}

function setSegments(segments: ConsensusWeightSegmentPercents[], persist = true) {
  consensusWeightsStore.update((s) => ({
    ...s,
    mode: 'custom',
    segments,
  }));
  if (persist) scheduleSave();
}

export function applyCustomPercents(percents: ConsensusPercentWeights, persist = true) {
  setSegments(legacyWeightsToSegments(percents), persist);
}

export function applySegmentPercents(
  index: number,
  percents: ConsensusPercentWeights,
  persist = true,
) {
  const state = get(consensusWeightsStore);
  const current = state.segments ?? [];
  if (!current[index]) return;
  const next = current.map((s, i) => (i === index ? { ...s, weights: percents } : s));
  setSegments(next, persist);
}

export function applySegmentRange(index: number, from: number, to: number) {
  const state = get(consensusWeightsStore);
  const current = state.segments ?? [];
  if (!current[index]) return;
  const clamped = clampSegmentDays(current, index, from, to);
  const next = current.map((s, i) => (i === index ? clamped : s));
  setSegments(next, true);
}

export function startCustomFromDefaults() {
  const state = get(consensusWeightsStore);
  if (state.lat == null || state.lon == null) return;
  setSegments(legacyWeightsToSegments(defaultPercentWeights(state.lat, state.lon, state.elevation)), true);
}

export function addCustomWeightSegment() {
  const state = get(consensusWeightsStore);
  if (state.lat == null || state.lon == null) return;
  const current = state.segments?.length
    ? state.segments
    : legacyWeightsToSegments(defaultPercentWeights(state.lat, state.lon, state.elevation));
  const next = addWeightSegment(
    current,
    defaultPercentWeights(state.lat, state.lon, state.elevation),
  );
  setSegments(next, true);
}

export function removeCustomWeightSegment(index: number) {
  const state = get(consensusWeightsStore);
  const current = state.segments ?? [];
  if (current.length <= 1) return;
  setSegments(
    current.filter((_, i) => i !== index),
    true,
  );
}

export async function resetConsensusWeightsToStandard() {
  const state = get(consensusWeightsStore);
  clearTimeout(saveTimer);
  saveTimer = undefined;
  consensusWeightsStore.update((s) => ({
    ...s,
    mode: 'standard',
    segments: null,
    saving: true,
  }));
  if (state.lat == null || state.lon == null) {
    consensusWeightsStore.update((s) => ({ ...s, saving: false }));
    return;
  }
  try {
    await apiDelete(state.lat, state.lon);
  } catch (e) {
    console.error('Failed to reset consensus weights', e);
    toast.error(t`Konsens-Gewichtung konnte nicht zurückgesetzt werden`, 4000);
  } finally {
    consensusWeightsStore.update((s) => ({ ...s, saving: false }));
  }
}
