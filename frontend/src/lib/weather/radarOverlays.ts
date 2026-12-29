import type { OfficialWeatherWarning } from './officialWarnings';
import type { ThunderstormCell } from './types';

/** Colors of DWD warning levels 1 to 4. */
const WARNING_COLORS: Record<string, string> = {
  Minor: '#f5c518',
  Moderate: '#f28c28',
  Severe: '#e53935',
  Extreme: '#8e24aa',
};

const SEVERITY_RANK: Record<string, number> = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };

/** The drawn track of a thunderstorm cell reaches this far. */
const CELL_TRACK_MINUTES = 30;
const EARTH_RADIUS_KM = 6371;

type Feature = {
  type: 'Feature';
  geometry:
    | { type: 'Polygon'; coordinates: number[][][] }
    | { type: 'Point'; coordinates: number[] }
    | { type: 'LineString'; coordinates: number[][] };
  properties: Record<string, string | number | boolean>;
};

export interface FeatureCollection {
  type: 'FeatureCollection';
  features: Feature[];
}

export function warningColor(severity: string): string {
  return WARNING_COLORS[severity] ?? WARNING_COLORS.Minor;
}

function closeRing(ring: number[][]): number[][] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
}

function warningTitle(warning: OfficialWeatherWarning): string {
  return warning.headline || warning.event;
}

/** Warning areas as GeoJSON; higher levels are drawn on top via `rank`. */
export function warningsToGeoJSON(warnings: OfficialWeatherWarning[]): FeatureCollection {
  const features: Feature[] = [];
  for (const warning of warnings) {
    for (const ring of warning.polygons ?? []) {
      if (ring.length < 3) continue;
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [closeRing(ring)] },
        properties: {
          color: warningColor(warning.severity),
          rank: SEVERITY_RANK[warning.severity] ?? 0,
          title: warningTitle(warning),
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

/** Destination point [lon, lat] on the sphere from a start point, direction 0 = north. */
export function destinationPoint(lat: number, lon: number, headingDeg: number, km: number): number[] {
  const rad = Math.PI / 180;
  const d = km / EARTH_RADIUS_KM;
  const heading = headingDeg * rad;
  const lat1 = lat * rad;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(heading));
  const lon2 =
    lon * rad +
    Math.atan2(Math.sin(heading) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [lon2 / rad, lat2 / rad];
}

export function cellSummary(cell: ThunderstormCell): string {
  const parts = ['Gewitterzelle'];
  if (cell.hail) parts.push('Hagel');
  if (cell.gust) parts.push(cell.maxGustKmh > 0 ? `Böen ${Math.round(cell.maxGustKmh)} km/h` : 'Sturmböen');
  if (cell.heavyRain) parts.push('Starkregen');
  if (cell.mesocyclone) parts.push('Rotation');
  if (cell.speedKmh > 0) parts.push(`zieht mit ${Math.round(cell.speedKmh)} km/h`);
  return parts.join(' · ');
}

/** Cells as points, plus their track for the next half hour if known. */
export function cellsToGeoJSON(cells: ThunderstormCell[]): FeatureCollection {
  const features: Feature[] = [];
  for (const cell of cells) {
    const severe = cell.hail || cell.mesocyclone || cell.gust;
    if (cell.headingDeg != null && cell.speedKmh > 0) {
      const km = (cell.speedKmh * CELL_TRACK_MINUTES) / 60;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [[cell.lon, cell.lat], destinationPoint(cell.lat, cell.lon, cell.headingDeg, km)],
        },
        properties: { severe },
      });
    }
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [cell.lon, cell.lat] },
      properties: { severe, title: cellSummary(cell) },
    });
  }
  return { type: 'FeatureCollection', features };
}
