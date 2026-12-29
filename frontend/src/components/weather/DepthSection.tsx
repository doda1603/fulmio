import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { depthDisplayLabel, fetchBathymetry, type BathymetryResult } from '$lib/bathymetryService';
import { formatDecimal } from '$lib/weather/utils';
import type { WeatherData } from '$lib/weatherService';
import { WeatherCollapsibleSection } from './WeatherCollapsibleSection';

// Depth of the water at the place; on land there is no card
interface Props {
  weatherData: WeatherData;
}

function confidenceHint(data: BathymetryResult): string {
  switch (data.confidence) {
    case 'high':
      return t`Höhere Datenqualität`;
    case 'medium':
      return t`Näherung, Raster etwa 1 km`;
    case 'low':
      return t`See-Übersichtsdaten, nicht exakt am Pin`;
    default:
      return '';
  }
}

function sourceLabel(data: BathymetryResult): string {
  switch (data.source) {
    case 'etopo1':
      return 'ETOPO1 / GEBCO (NOAA)';
    case 'hydrolakes':
      return 'HydroLAKES';
    case 'overpass':
      return 'OpenStreetMap';
    default:
      return '';
  }
}

export function DepthSection({ weatherData }: Props) {
  const lat = weatherData.location.latitude;
  const lon = weatherData.location.longitude;
  const placeKey = `${lat},${lon}`;

  // The answer carries its place, so a new one hides the old one by itself
  const [answer, setAnswer] = useState<{ key: string; data: BathymetryResult } | null>(null);
  const depthData = answer?.key === placeKey && answer.data.available ? answer.data : null;

  useEffect(() => {
    const controller = new AbortController();
    void fetchBathymetry(lat, lon, controller.signal).then((data) => {
      if (!controller.signal.aborted) setAnswer({ key: placeKey, data });
    });
    return () => controller.abort();
  }, [placeKey, lat, lon]);

  if (!depthData) return null;

  const summary = [depthData.depth_m != null ? `${formatDecimal(depthData.depth_m, 0)} m` : null, depthData.water_name]
    .filter(Boolean)
    .join(' · ');
  const source = sourceLabel(depthData);

  return (
    <WeatherCollapsibleSection
      title={t`Wassertiefe`}
      subtitle={summary}
      icon="anchor"
      iconClass="bg-cyan-50 text-cyan-600 dark:bg-cyan-900/30 dark:text-cyan-400"
    >
      <p className="mt-4 flex items-baseline gap-2">
        <span className="wx-display text-4xl font-bold tabular-nums text-cyan-700 dark:text-cyan-300">
          {depthData.depth_m != null ? formatDecimal(depthData.depth_m, 0) : '–'}
        </span>
        <span className="text-lg text-gray-600 dark:text-gray-300">m</span>
      </p>
      <p className="mt-1 text-sm font-medium text-gray-700 dark:text-gray-200">{depthDisplayLabel(depthData)}</p>
      {depthData.depth_avg_m != null && depthData.source === 'hydrolakes' && (
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{t`Im Mittel ca. ${formatDecimal(depthData.depth_avg_m, 0)} m`}</p>
      )}
      <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
        {[confidenceHint(depthData), source ? t`Quelle: ${source}` : ''].filter(Boolean).join(' · ')}
      </p>
    </WeatherCollapsibleSection>
  );
}
