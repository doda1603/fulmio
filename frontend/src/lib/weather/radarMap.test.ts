import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudMapPayload, NowcastMapPayload } from './radarNowcast';

// MapLibre needs WebGL. The fake remembers sources, layers and handlers; the controller
// sees nothing more of the map.
class FakeMap {
  static all: FakeMap[] = [];
  /** false: the first tiles are still loading, `load` has not fired yet */
  static ready = true;
  sources = new Map<string, { updateImage: ReturnType<typeof vi.fn>; setCoordinates: ReturnType<typeof vi.fn>; setTiles: ReturnType<typeof vi.fn> }>();
  layers = new Map<string, { visibility?: string }>([['background', {}], ['labels', {}]]);
  handlers: { event: string; layer?: string; run: (e?: unknown) => void }[] = [];
  removed = false;
  constructor() {
    FakeMap.all.push(this);
  }
  addControl() {}
  getSource(id: string) {
    return this.sources.get(id);
  }
  addSource(id: string) {
    this.sources.set(id, { updateImage: vi.fn(), setCoordinates: vi.fn(), setTiles: vi.fn() });
  }
  getLayer(id: string) {
    return this.layers.get(id);
  }
  addLayer(layer: { id: string; layout?: { visibility?: string } }, before?: string) {
    const order = [...this.layers].filter(([id]) => id !== layer.id);
    const at = before ? order.findIndex(([id]) => id === before) : -1;
    order.splice(at < 0 ? order.length : at, 0, [layer.id, { visibility: layer.layout?.visibility }]);
    this.layers = new Map(order);
  }
  setLayoutProperty(id: string, _: string, value: string) {
    this.layers.set(id, { visibility: value });
  }
  setPaintProperty() {}
  setMaxBounds() {}
  /** As in reality: false as soon as anything is loading, and on this map that happens all the time */
  isStyleLoaded() {
    return false;
  }
  loaded() {
    return FakeMap.ready;
  }
  resize() {}
  once(event: string, run: () => void) {
    this.handlers.push({ event, run });
  }
  on(event: string, layer: string, run: (e?: unknown) => void) {
    this.handlers.push({ event, layer, run });
  }
  remove() {
    this.removed = true;
  }
}

const answers = vi.hoisted(() => ({
  radar: null as unknown,
  clouds: null as unknown,
  cells: null as unknown,
  warnings: [] as unknown[],
  signals: [] as AbortSignal[],
  loadMapLibre: vi.fn(),
}));

vi.mock('./mapLibre', () => ({ loadMapLibre: answers.loadMapLibre }));
vi.mock('./officialWarnings', () => ({ fetchNearbyOfficialWarnings: async () => answers.warnings }));
vi.mock('./radarNowcast', async (original) => ({
  ...(await original<typeof import('./radarNowcast')>()),
  fetchNowcastMap: async (_lat: number, _lon: number, signal: AbortSignal) => {
    answers.signals.push(signal);
    return answers.radar;
  },
  fetchCloudMap: async () => answers.clouds,
  fetchThunderstormCells: async () => answers.cells,
}));

import { createRadarMap, END_HOLD_TICKS, FRAME_MS } from './radarMap';

const corners: [number, number][] = [
  [7, 49],
  [9, 49],
  [9, 47],
  [7, 47],
];
const radar: NowcastMapPayload = {
  available: true,
  coordinates: corners,
  frames: ['10:00', '10:05', '10:10'].map((t) => ({ time: `2026-12-26T${t}:00Z`, pngBase64: t })),
};
const clouds: CloudMapPayload = { available: true, pngBase64: 'wolken', coordinates: corners, time: '2026-12-26T10:00:00Z' };
const place = { lat: 48, lon: 8, wind: () => null };
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('createRadarMap', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeMap.all = [];
    FakeMap.ready = true;
    answers.radar = radar;
    answers.clouds = null;
    answers.cells = null;
    answers.warnings = [];
    answers.signals = [];
    const control = class {};
    const marker = class {
      setLngLat = () => this;
      addTo = () => this;
      remove = () => {};
    };
    answers.loadMapLibre.mockResolvedValue({ Map: FakeMap, NavigationControl: control, AttributionControl: control, Marker: marker });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('spielt die Bilder ab, hält am letzten an und beginnt dann neu', async () => {
    const map = createRadarMap(true);
    map.mount(document.createElement('div'), place);
    await settle();
    expect(map.getView()).toMatchObject({ mapReady: true, failed: false, frameIndex: 0 });
    await vi.advanceTimersByTimeAsync(FRAME_MS * 2);
    expect(map.getView().frameIndex).toBe(2);
    expect(FakeMap.all[0].sources.get('radar')?.updateImage).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'data:image/png;base64,10:10' }));
    await vi.advanceTimersByTimeAsync(FRAME_MS * (END_HOLD_TICKS - 1));
    expect(map.getView().frameIndex).toBe(2);
    await vi.advanceTimersByTimeAsync(FRAME_MS);
    expect(map.getView().frameIndex).toBe(0);
  });

  it('zeigt den Regen auch, wenn gerade etwas anderes lädt, und immer über den Wolken', async () => {
    answers.clouds = clouds;
    const map = createRadarMap(true);
    map.mount(document.createElement('div'), place);
    await settle();
    expect([...FakeMap.all[0].layers.keys()]).toEqual(['background', 'cloud-overlay', 'radar-overlay', 'labels']);
    await vi.advanceTimersByTimeAsync(FRAME_MS);
    expect(FakeMap.all[0].sources.get('radar')?.updateImage).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'data:image/png;base64,10:05' }));
  });

  it('holt Regen und Wolken nach, die vor der Karte da waren', async () => {
    FakeMap.ready = false;
    answers.clouds = clouds;
    const map = createRadarMap(true);
    map.mount(document.createElement('div'), place);
    await settle();
    expect(FakeMap.all[0].getLayer('radar-overlay')).toBeUndefined();
    for (const h of FakeMap.all[0].handlers.filter((x) => x.event === 'load')) h.run();
    expect([...FakeMap.all[0].layers.keys()]).toEqual(['background', 'cloud-overlay', 'radar-overlay', 'labels']);
  });

  it('hält an, sobald jemand ein Bild wählt, und läuft von dort weiter', async () => {
    const map = createRadarMap(true);
    map.mount(document.createElement('div'), place);
    await settle();
    map.seek(1);
    await vi.advanceTimersByTimeAsync(FRAME_MS * 4);
    expect(map.getView()).toMatchObject({ playing: false, frameIndex: 1 });
    map.togglePlaying();
    await vi.advanceTimersByTimeAsync(FRAME_MS);
    expect(map.getView()).toMatchObject({ playing: true, frameIndex: 2 });
  });

  it('spielt ohne Bewegung nichts von selbst ab', async () => {
    const map = createRadarMap(false);
    map.mount(document.createElement('div'), place);
    await settle();
    await vi.advanceTimersByTimeAsync(FRAME_MS * 4);
    expect(map.getView().frameIndex).toBe(0);
  });

  it('baut ab und wieder auf, ohne dass vom ersten Mal etwas übrig bleibt', async () => {
    const map = createRadarMap(true);
    const container = document.createElement('div');
    const unmount = map.mount(container, place);
    await settle();
    await vi.advanceTimersByTimeAsync(FRAME_MS);
    unmount();
    expect(FakeMap.all[0].removed).toBe(true);
    expect(answers.signals[0].aborted).toBe(true);
    expect(map.getView()).toMatchObject({ mapReady: false, frames: [], frameIndex: 0 });
    await vi.advanceTimersByTimeAsync(FRAME_MS * 3);
    expect(map.getView().frameIndex).toBe(0);

    map.mount(container, place);
    await settle();
    expect(FakeMap.all).toHaveLength(2);
    expect(FakeMap.all[1].getLayer('radar-overlay')).toBeDefined();
    expect(map.getView()).toMatchObject({ mapReady: true, frameIndex: 0 });
  });

  it('legt keine Karte mehr an, wenn die Seite vorher ging', async () => {
    const map = createRadarMap(true);
    map.mount(document.createElement('div'), place)();
    await settle();
    expect(FakeMap.all).toHaveLength(0);
    expect(map.getView().failed).toBe(false);
  });

  it('meldet, wenn es hier kein Radar gibt oder die Karte nicht startet', async () => {
    answers.radar = { available: false };
    const away = createRadarMap(true);
    away.mount(document.createElement('div'), place);
    await settle();
    expect(away.getView().failed).toBe(true);

    answers.loadMapLibre.mockRejectedValueOnce(new Error('WebGL'));
    const broken = createRadarMap(true);
    broken.mount(document.createElement('div'), place);
    await settle();
    expect(broken.getView().failed).toBe(true);
  });

  it('sagt dazu, wenn nichts fällt, und vergisst es mit der Karte', async () => {
    answers.radar = { ...radar, precip: { peakKm2: 0 } };
    const map = createRadarMap(true);
    const unmount = map.mount(document.createElement('div'), place);
    await settle();
    expect(map.getView()).toMatchObject({ dry: true, hint: expect.stringContaining('Kein Niederschlag') });
    unmount();
    expect(map.getView()).toMatchObject({ dry: false, hint: null });
  });

  it('blendet Ebenen aus und merkt sich das', async () => {
    answers.clouds = clouds;
    const map = createRadarMap(false);
    map.mount(document.createElement('div'), place);
    await settle();
    map.toggleLayer('clouds');
    expect(FakeMap.all[0].getLayer('cloud-overlay')).toEqual({ visibility: 'none' });
    expect(createRadarMap(false).getView().layers).toEqual({ rain: true, clouds: false, warnings: true, cells: true });
  });

  it('nennt die angetippte Zelle, bis ihre Ebene ausgeht', async () => {
    answers.cells = { cells: [{ lat: 48, lon: 8, speedKmh: 0 }] };
    const map = createRadarMap(false);
    map.mount(document.createElement('div'), place);
    await settle();
    const tap = FakeMap.all[0].handlers.find((h) => h.layer === 'cell-point');
    tap?.run({ features: [{ properties: { title: 'Gewitterzelle' } }] });
    expect(map.getView().note).toBe('Gewitterzelle');
    map.toggleLayer('rain');
    expect(map.getView().note).toBe('Gewitterzelle');
    map.toggleLayer('cells');
    expect(map.getView().note).toBeNull();
  });
});
