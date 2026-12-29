import lakesData from './data/lakes_europe.json';

type LakeRecord = {
  name: string;
  depth_max_m: number;
  depth_avg_m: number;
  polygon: number[][];
};

function pointInPolygon(lon: number, lat: number, polygon: number[][]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  let j = polygon.length - 1;
  for (let i = 0; i < polygon.length; i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi) {
      inside = !inside;
    }
    j = i;
  }
  return inside;
}

/** Inland lake – no astronomical tides; depth via the water depth module. */
export function isInlandLake(lat: number, lon: number): { onLake: boolean; name?: string } {
  const lakes = (lakesData as { lakes: LakeRecord[] }).lakes;
  for (const lake of lakes) {
    if (pointInPolygon(lon, lat, lake.polygon)) {
      return { onLake: true, name: lake.name };
    }
  }
  return { onLake: false };
}
