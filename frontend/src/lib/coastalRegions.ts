/**
 * Broad preselection for the tides: only there is sea level data requested at all,
 * whether there is any is decided by the request (lib/weather/tideAvailability.ts).
 * Deliberately coarse so no coast is missing. The consensus uses its own, narrow
 * coastal strips (lib/weather/consensusTerrain.ts).
 */
export interface CoastalRegion {
  name: string;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

export const COASTAL_REGIONS: CoastalRegion[] = [
  { name: 'North Sea Coast', minLat: 51.0, maxLat: 58.0, minLon: -5.0, maxLon: 10.0 },
  { name: 'Baltic Coast', minLat: 53.0, maxLat: 66.0, minLon: 10.0, maxLon: 30.0 },
  { name: 'Mediterranean Coast', minLat: 35.0, maxLat: 46.0, minLon: -6.0, maxLon: 36.0 },
  { name: 'Atlantic Coast', minLat: 36.0, maxLat: 63.0, minLon: -12.0, maxLon: -1.0 },
  { name: 'Canary Islands', minLat: 27.5, maxLat: 29.5, minLon: -18.5, maxLon: -13.0 },
  { name: 'Azores', minLat: 36.5, maxLat: 40.0, minLon: -32.0, maxLon: -24.5 },
  { name: 'Balearic Islands', minLat: 38.5, maxLat: 40.5, minLon: 1.0, maxLon: 4.5 },
  { name: 'British Isles', minLat: 49.5, maxLat: 59.0, minLon: -11.0, maxLon: 2.0 },
  { name: 'Greek Islands', minLat: 34.5, maxLat: 41.0, minLon: 22.0, maxLon: 30.0 },
  { name: 'Norwegian Coast', minLat: 58.0, maxLat: 71.0, minLon: 4.0, maxLon: 31.0 },
  { name: 'Scottish Highlands & Fjords', minLat: 56.0, maxLat: 59.5, minLon: -6.5, maxLon: 2.0 },
  { name: 'Iceland Coast', minLat: 63.0, maxLat: 67.0, minLon: -25.0, maxLon: -13.0 },
  { name: 'US East Coast', minLat: 25.0, maxLat: 45.0, minLon: -81.0, maxLon: -66.0 },
  { name: 'US West Coast', minLat: 32.0, maxLat: 49.0, minLon: -125.0, maxLon: -117.0 },
  { name: 'Gulf Coast', minLat: 25.0, maxLat: 31.0, minLon: -98.0, maxLon: -80.0 },
  { name: 'Japan Coast', minLat: 30.0, maxLat: 46.0, minLon: 128.0, maxLon: 146.0 },
  { name: 'Korean Peninsula', minLat: 33.0, maxLat: 43.0, minLon: 124.0, maxLon: 132.0 },
  { name: 'China Coast', minLat: 20.0, maxLat: 41.0, minLon: 110.0, maxLon: 125.0 },
  { name: 'Australian Coast', minLat: -44.0, maxLat: -10.0, minLon: 112.0, maxLon: 154.0 },
  { name: 'New Zealand Coast', minLat: -47.5, maxLat: -34.0, minLon: 166.0, maxLon: 179.0 },
];

export function isCoastalRegion(lat: number, lon: number): boolean {
  for (const region of COASTAL_REGIONS) {
    if (
      lat >= region.minLat &&
      lat <= region.maxLat &&
      lon >= region.minLon &&
      lon <= region.maxLon
    ) {
      return true;
    }
  }
  return false;
}
