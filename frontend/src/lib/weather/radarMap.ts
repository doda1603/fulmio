import { t } from '@lingui/core/macro';
import type { ImageSource, Map as MapLibreMap, RasterTileSource } from 'maplibre-gl';
import { config } from '../config';
import { loadMapLibre } from './mapLibre';
import { fetchNearbyOfficialWarnings } from './officialWarnings';
import {
  driftedCloudCorners,
  fetchCloudMap,
  fetchNowcastMap,
  fetchThunderstormCells,
  radarHint,
  type CloudMapPayload,
  type CloudSteering,
  type NowcastMapCorner,
  type NowcastMapFrame,
  type NowcastMapPayload,
} from './radarNowcast';
import { cellsToGeoJSON, warningsToGeoJSON, type FeatureCollection } from './radarOverlays';

// The radar map without an interface: creates the map, loads radar, clouds, warnings and cells
// and plays the frames. The component only subscribes to the state (`getView`) and calls the
// methods. Timers and network responses always read the current state here.

export type RadarLayer = 'rain' | 'clouds' | 'warnings' | 'cells';

export interface RadarView {
  /** Radar frames for the next two hours, empty without radar */
  frames: NowcastMapFrame[];
  frameIndex: number;
  playing: boolean;
  failed: boolean;
  mapReady: boolean;
  layers: Record<RadarLayer, boolean>;
  clouds: CloudMapPayload | null;
  warningAreas: FeatureCollection | null;
  stormCells: FeatureCollection | null;
  /** Why little or nothing can be seen (`radarHint`) */
  hint: string | null;
  /** Nothing falls anywhere on the map in the next two hours */
  dry: boolean;
  /** Label of the last tapped warning area or cell. */
  note: string | null;
}

export interface RadarPlace {
  lat: number;
  lon: number;
  /** Upper wind when the clouds are fetched */
  wind: () => CloudSteering | null;
}

export interface RadarMap {
  getView: () => RadarView;
  subscribe: (listener: () => void) => () => void;
  /** Builds the map into the frame. Returns what tears it down again. */
  mount: (container: HTMLElement, place: RadarPlace) => () => void;
  setDark: (dark: boolean) => void;
  togglePlaying: () => void;
  /** Shows one frame and pauses the animation */
  seek: (index: number) => void;
  toggleLayer: (layer: RadarLayer) => void;
  closeNote: () => void;
  /** Image of the map for sharing, null if it cannot be read */
  capture: () => Promise<Blob | null>;
}

export const FRAME_MS = 260;
/** The last frame stays for this many ticks before the loop starts over. */
export const END_HOLD_TICKS = 5;
const LAYER_PREFS_KEY = 'nowcast-radar-layers';
const WARNINGS_RADIUS_KM = 200;

const BG_LIGHT = '#dfe9f2';
const BG_DARK = '#18181b';

const LAYER_IDS: Record<RadarLayer, string[]> = {
  rain: ['radar-overlay'],
  clouds: ['cloud-overlay'],
  warnings: ['warning-fill', 'warning-line'],
  cells: ['cell-track', 'cell-point'],
};

type Corners = [NowcastMapCorner, NowcastMapCorner, NowcastMapCorner, NowcastMapCorner];

/** What is attached to the map and disappears with it */
const NOTHING_LOADED = {
  frames: [],
  frameIndex: 0,
  failed: false,
  mapReady: false,
  clouds: null,
  warningAreas: null,
  stormCells: null,
  hint: null,
  dry: false,
  note: null,
} satisfies Partial<RadarView>;

function loadLayerPrefs(): Record<RadarLayer, boolean> {
  const layers = { rain: true, clouds: true, warnings: true, cells: true };
  try {
    const raw = localStorage.getItem(LAYER_PREFS_KEY);
    if (!raw) return layers;
    const p = JSON.parse(raw) as Partial<Record<RadarLayer, unknown>>;
    for (const layer of Object.keys(layers) as RadarLayer[]) {
      const stored = p[layer];
      if (typeof stored === 'boolean') layers[layer] = stored;
    }
  } catch {
    /* without storage the default values apply */
  }
  return layers;
}

function saveLayerPrefs(layers: Record<RadarLayer, boolean>) {
  try {
    localStorage.setItem(LAYER_PREFS_KEY, JSON.stringify(layers));
  } catch {
    /* not critical */
  }
}

function cartoTileUrl(path: string): string {
  const retina = (window.devicePixelRatio ?? 1) > 1 ? '@2x' : '';
  const base = `https://basemaps.cartocdn.com/${path}/{z}/{x}/{y}${retina}.png`;
  const key = config.cartoApiKey;
  return key ? `${base}?key=${encodeURIComponent(key)}` : base;
}

// Map without labels at the bottom, place names above rain and clouds so they stay readable.
const basemapTiles = (dark: boolean) => [cartoTileUrl(dark ? 'dark_nolabels' : 'rastertiles/voyager_nolabels')];
const labelTiles = (dark: boolean) => [cartoTileUrl(dark ? 'dark_only_labels' : 'rastertiles/voyager_only_labels')];

const radarOpacity = (dark: boolean) => (dark ? 0.85 : 0.8);
const visibility = (visible: boolean) => (visible ? 'visible' : 'none');
const dataUrl = (b64: string) => `data:image/png;base64,${b64}`;

const asCorners = (corners: NowcastMapCorner[]): Corners => [corners[0], corners[1], corners[2], corners[3]];

function radarCorners(data: NowcastMapPayload): Corners | null {
  if (data.coordinates?.length === 4) return asCorners(data.coordinates);
  const c = data.center;
  const km = data.km ?? 160;
  if (!c) return null;
  const dLat = km / 2 / 111;
  const dLon = km / 2 / (111 * Math.cos((c.lat * Math.PI) / 180));
  return [
    [c.lon - dLon, c.lat + dLat],
    [c.lon + dLon, c.lat + dLat],
    [c.lon + dLon, c.lat - dLat],
    [c.lon - dLon, c.lat - dLat],
  ];
}

export function createRadarMap(autoplay: boolean): RadarMap {
  let view: RadarView = { ...NOTHING_LOADED, playing: autoplay, layers: loadLayerPrefs() };
  const listeners = new Set<() => void>();

  let dark = false;
  let map: MapLibreMap | null = null;
  let payload: NowcastMapPayload | null = null;
  let radarLayerReady = false;
  let playTimer: ReturnType<typeof setInterval> | null = null;
  let holdTicks = 0;

  function change(next: Partial<RadarView>) {
    view = { ...view, ...next };
    for (const listener of listeners) listener();
  }

  const currentFrame = (): NowcastMapFrame | null => view.frames[view.frameIndex] ?? null;

  // --- Base map ---

  function setTiles(id: string, tiles: string[]) {
    map?.getSource<RasterTileSource>(id)?.setTiles(tiles);
  }

  function applyBasemapTheme() {
    if (!map) return;
    setTiles('basemap', basemapTiles(dark));
    setTiles('labels', labelTiles(dark));
    if (map.getLayer('background')) {
      map.setPaintProperty('background', 'background-color', dark ? BG_DARK : BG_LIGHT);
    }
    if (map.getLayer('radar-overlay')) {
      map.setPaintProperty('radar-overlay', 'raster-opacity', radarOpacity(dark));
    }
    applyCloudPaint();
  }

  // Clouds are white with opacity; on a light map they are darkened to gray.
  function applyCloudPaint() {
    if (!map?.getLayer('cloud-overlay')) return;
    map.setPaintProperty('cloud-overlay', 'raster-brightness-max', dark ? 1 : 0.5);
    map.setPaintProperty('cloud-overlay', 'raster-opacity', dark ? 0.72 : 0.7);
  }

  // --- Frames ---

  function applyFrame() {
    const frame = currentFrame();
    if (!map || !radarLayerReady || !frame || !payload) return;
    const coordinates = radarCorners(payload);
    if (!coordinates) return;
    map.getSource<ImageSource>('radar')?.updateImage({ url: dataUrl(frame.pngBase64), coordinates });
  }

  /** Time for which the clouds are shown: the current radar frame, without radar now. */
  function cloudCorners(data: CloudMapPayload): Corners | null {
    const frame = currentFrame();
    const at = frame?.time ? new Date(frame.time).getTime() : Date.now();
    const corners = driftedCloudCorners(data, at);
    return corners ? asCorners(corners) : null;
  }

  // Clouds move along with the estimated cloud drift to the time of the radar frame.
  function applyCloudFrame() {
    if (!map || !view.clouds) return;
    const coordinates = cloudCorners(view.clouds);
    if (coordinates) map.getSource<ImageSource>('clouds')?.setCoordinates(coordinates);
  }

  function showFrame(frameIndex: number, playing = view.playing) {
    change({ frameIndex, playing });
    applyFrame();
    applyCloudFrame();
  }

  function stopPlay() {
    if (playTimer != null) clearInterval(playTimer);
    playTimer = null;
  }

  function startPlay() {
    stopPlay();
    if (!view.playing || view.frames.length < 2) return;
    holdTicks = 0;
    playTimer = setInterval(() => {
      if (view.frameIndex < view.frames.length - 1) {
        showFrame(view.frameIndex + 1);
        return;
      }
      holdTicks += 1;
      if (holdTicks < END_HOLD_TICKS) return;
      holdTicks = 0;
      showFrame(0);
    }, FRAME_MS);
  }

  // --- Layers ---
  // Each one is added as soon as the map is ready (mapReady); markReady catches up on whatever arrived
  // before. Do not wait for isStyleLoaded: even afterwards it is false again and again while an image or
  // a tile is loading, and load only fires once. When clouds and radar arrived together, the rain was
  // therefore missing entirely while the time slider kept running.

  function ensureRadarOverlay(data: NowcastMapPayload) {
    if (!map || !view.mapReady || radarLayerReady || !data.frames?.length) return;
    const corners = radarCorners(data);
    if (!corners) return;
    if (!map.getSource('radar')) {
      map.addSource('radar', { type: 'image', url: dataUrl(data.frames[0].pngBase64), coordinates: corners });
      map.addLayer(
        {
          id: 'radar-overlay',
          type: 'raster',
          source: 'radar',
          layout: { visibility: visibility(view.layers.rain) },
          paint: {
            'raster-opacity': radarOpacity(dark),
            'raster-fade-duration': 0,
            'raster-resampling': 'nearest',
          },
        },
        'labels',
      );
    }
    radarLayerReady = true;
    applyFrame();
  }

  function ensureCloudOverlay(data: CloudMapPayload) {
    if (!map || !view.mapReady || !data.available || !data.pngBase64 || data.coordinates?.length !== 4) return;
    if (map.getSource('clouds')) return;
    const coordinates = cloudCorners(data);
    if (!coordinates) return;
    map.addSource('clouds', { type: 'image', url: dataUrl(data.pngBase64), coordinates });
    // Clouds below the rain, so precipitation is always on top.
    const before = map.getLayer('radar-overlay') ? 'radar-overlay' : 'labels';
    map.addLayer(
      {
        id: 'cloud-overlay',
        type: 'raster',
        source: 'clouds',
        layout: { visibility: visibility(view.layers.clouds) },
        paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' },
      },
      before,
    );
    applyCloudPaint();
  }

  /** Warning areas below the cells; both above rain and labels so they stay visible. */
  function ensureWarningOverlay(data: FeatureCollection) {
    if (!map || !view.mapReady || !data.features.length) return;
    if (map.getSource('warnings')) return;
    map.addSource('warnings', { type: 'geojson', data: data as never });
    const before = map.getLayer('cell-track') ? 'cell-track' : undefined;
    const visible = visibility(view.layers.warnings);
    map.addLayer(
      {
        id: 'warning-fill',
        type: 'fill',
        source: 'warnings',
        layout: { visibility: visible, 'fill-sort-key': ['get', 'rank'] },
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.16 },
      },
      before,
    );
    map.addLayer(
      {
        id: 'warning-line',
        type: 'line',
        source: 'warnings',
        layout: { visibility: visible, 'line-sort-key': ['get', 'rank'] },
        paint: { 'line-color': ['get', 'color'], 'line-width': 1.5, 'line-opacity': 0.9 },
      },
      before,
    );
    map.on('click', 'warning-fill', (e) => {
      const hit = e.features?.reduce((top, f) => ((f.properties?.rank ?? 0) > (top.properties?.rank ?? 0) ? f : top));
      change({ note: (hit?.properties?.title as string | undefined) ?? null });
    });
  }

  function ensureCellOverlay(data: FeatureCollection) {
    if (!map || !view.mapReady || !data.features.length) return;
    if (map.getSource('cells')) return;
    map.addSource('cells', { type: 'geojson', data: data as never });
    const visible = visibility(view.layers.cells);
    const color = ['case', ['get', 'severe'], '#d81b60', '#7c3aed'] as never;
    map.addLayer({
      id: 'cell-track',
      type: 'line',
      source: 'cells',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { visibility: visible, 'line-cap': 'round' },
      paint: { 'line-color': color, 'line-width': 2.5, 'line-dasharray': [1, 2] },
    });
    map.addLayer({
      id: 'cell-point',
      type: 'circle',
      source: 'cells',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { visibility: visible },
      paint: {
        'circle-radius': ['case', ['get', 'severe'], 8, 6],
        'circle-color': color,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    });
    map.on('click', 'cell-point', (e) => {
      change({ note: (e.features?.[0]?.properties?.title as string | undefined) ?? null });
    });
  }

  // --- Setup ---

  async function build(
    container: HTMLElement,
    { lat, lon, wind }: RadarPlace,
    signal: AbortSignal,
    onCleanup: (cleanup: () => void) => void,
  ) {
    const ml = await loadMapLibre();
    if (signal.aborted) return;

    const created = new ml.Map({
      container,
      style: {
        version: 8,
        sources: {
          basemap: {
            type: 'raster',
            tiles: basemapTiles(dark),
            tileSize: 256,
            attribution: t`Radar © DWD · Satellit © EUMETSAT · © OpenStreetMap © CARTO`,
          },
          labels: {
            type: 'raster',
            tiles: labelTiles(dark),
            tileSize: 256,
          },
        },
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': dark ? BG_DARK : BG_LIGHT } },
          { id: 'basemap', type: 'raster', source: 'basemap' },
          { id: 'labels', type: 'raster', source: 'labels' },
        ],
      },
      center: [lon, lat],
      zoom: 8.4,
      attributionControl: false,
      // One finger scrolls the page, two fingers move the map.
      cooperativeGestures: true,
      locale: {
        'CooperativeGesturesHandler.MobileHelpText': t`Zum Verschieben der Karte zwei Finger verwenden`,
        'CooperativeGesturesHandler.WindowsHelpText': t`Zum Zoomen Strg + Scrollen verwenden`,
        'CooperativeGesturesHandler.MacHelpText': t`Zum Zoomen ⌘ + Scrollen verwenden`,
        'NavigationControl.ZoomIn': t`Hineinzoomen`,
        'NavigationControl.ZoomOut': t`Herauszoomen`,
      },
      minZoom: 6,
      maxZoom: 12,
    });
    map = created;
    onCleanup(() => {
      created.remove();
      map = null;
    });

    created.addControl(new ml.NavigationControl({ showCompass: false, showZoom: true }), 'top-right');
    created.addControl(new ml.AttributionControl({ compact: true }), 'bottom-right');
    // Attribution starts collapsed (ⓘ), otherwise it covers the bottom edge of the map.
    created.once('load', () =>
      container
        .querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show')
        ?.classList.remove('maplibregl-compact-show'),
    );

    const pin = document.createElement('span');
    pin.className = 'nowcast-radar-pin';
    const marker = new ml.Marker({ element: pin, anchor: 'center' }).setLngLat([lon, lat]).addTo(created);
    onCleanup(() => marker.remove());

    const markReady = () => {
      if (signal.aborted) return;
      created.resize();
      change({ mapReady: true });
      if (payload) ensureRadarOverlay(payload);
      if (view.clouds) ensureCloudOverlay(view.clouds);
      if (view.stormCells) ensureCellOverlay(view.stormCells);
      if (view.warningAreas) ensureWarningOverlay(view.warningAreas);
    };
    if (created.loaded()) markReady();
    else created.once('load', markReady);
    created.once('idle', markReady);

    const resizer = new ResizeObserver(() => map?.resize());
    resizer.observe(container);
    onCleanup(() => resizer.disconnect());
    requestAnimationFrame(() => map?.resize());

    // Load clouds independently of the radar: if they are missing, the map remains usable.
    // The upper wind steps in where the satellite image yields no cloud drift.
    void fetchCloudMap(lat, lon, signal, wind()).then((clouds) => {
      if (signal.aborted || !clouds?.available) return;
      change({ clouds });
      ensureCloudOverlay(clouds);
    });

    // Same for warnings and cells: they are an extra, not part of the radar.
    void fetchThunderstormCells(lat, lon, signal).then((result) => {
      if (signal.aborted || !result?.cells?.length) return;
      const stormCells = cellsToGeoJSON(result.cells);
      change({ stormCells });
      ensureCellOverlay(stormCells);
    });
    void fetchNearbyOfficialWarnings(lat, lon, WARNINGS_RADIUS_KM, signal).then((warnings) => {
      if (signal.aborted || !warnings.length) return;
      const warningAreas = warningsToGeoJSON(warnings);
      change({ warningAreas });
      ensureWarningOverlay(warningAreas);
    });

    const data = await fetchNowcastMap(lat, lon, signal);
    if (signal.aborted) return;
    if (!data?.available || !data.frames?.length) {
      change({ failed: true });
      return;
    }
    payload = data;
    change({ frames: data.frames, frameIndex: 0, hint: radarHint(data), dry: data.precip?.peakKm2 === 0 });
    const corners = radarCorners(data);
    if (corners) {
      const lons = corners.map((c) => c[0]);
      const lats = corners.map((c) => c[1]);
      const pad = 0.12;
      created.setMaxBounds([
        [Math.min(...lons) - pad, Math.min(...lats) - pad],
        [Math.max(...lons) + pad, Math.max(...lats) + pad],
      ]);
    }
    ensureRadarOverlay(data);
    // Until now the clouds were at the present, from here on at the time of the radar frame
    applyCloudFrame();
    startPlay();
  }

  return {
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    mount(container, place) {
      const closing = new AbortController();
      const cleanups: (() => void)[] = [];
      build(container, place, closing.signal, (cleanup) => cleanups.push(cleanup)).catch(() => {
        if (!closing.signal.aborted) change({ failed: true });
      });
      return () => {
        closing.abort();
        stopPlay();
        // Last created first, the map itself at the end
        for (const cleanup of cleanups.reverse()) cleanup();
        payload = null;
        radarLayerReady = false;
        change(NOTHING_LOADED);
      };
    },
    setDark(next) {
      dark = next;
      applyBasemapTheme();
    },
    togglePlaying() {
      change({ playing: !view.playing });
      startPlay();
    },
    seek(index) {
      stopPlay();
      showFrame(index, false);
    },
    toggleLayer(layer) {
      const layers = { ...view.layers, [layer]: !view.layers[layer] };
      // The note belongs to an area or a cell that is about to disappear
      const note = layer === 'warnings' || layer === 'cells' ? null : view.note;
      change({ layers, note });
      saveLayerPrefs(layers);
      for (const id of LAYER_IDS[layer]) {
        if (map?.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility(layers[layer]));
      }
    },
    closeNote: () => change({ note: null }),
    /** The map image is only readable right after drawing, hence in the render event. */
    capture() {
      return new Promise((resolve) => {
        const drawn = map;
        if (!drawn) {
          resolve(null);
          return;
        }
        drawn.once('render', () => {
          try {
            drawn.getCanvas().toBlob(resolve, 'image/png');
          } catch {
            resolve(null);
          }
        });
        drawn.triggerRepaint();
      });
    },
  };
}
