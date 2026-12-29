import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

let maplibreModule: typeof import('maplibre-gl') | null = null;

/** Loads MapLibre only when the radar map is needed. */
export async function loadMapLibre(): Promise<typeof import('maplibre-gl')> {
  if (!maplibreModule) {
    maplibreModule = await import('maplibre-gl');
    // MapLibre looks for its worker next to its own module, in the bundled chunk it is not
    // there. Without a worker, GeoJSON and vector sources never load, and there is no error.
    maplibreModule.setWorkerUrl(maplibreWorkerUrl);
  }
  return maplibreModule;
}
