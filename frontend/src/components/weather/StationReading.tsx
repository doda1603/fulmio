import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import {
  fetchStationObservation,
  stationReadings,
  stationTimeLabel,
  type StationObservation,
} from '$lib/weather/stationData';

interface Props {
  lat: number;
  lon: number;
  timezone?: string;
}

export function StationReading({ lat, lon, timezone }: Props) {
  const placeKey = `${lat},${lon}`;
  // The answer carries its place, so the reading of the last one is gone at once
  const [answer, setAnswer] = useState<{ key: string; observation: StationObservation | null } | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchStationObservation(lat, lon, ctrl.signal).then((observation) => {
      if (!ctrl.signal.aborted) setAnswer({ key: placeKey, observation });
    });
    return () => ctrl.abort();
  }, [placeKey, lat, lon]);

  const observation = answer?.key === placeKey ? answer.observation : null;
  const readings = observation ? stationReadings(observation) : [];
  const timeLabel = observation ? stationTimeLabel(observation, timezone) : null;

  if (!observation?.station || !readings.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-2xl bg-white/60 px-3 py-2 text-xs text-gray-700 dark:bg-zinc-900/50 dark:text-gray-200">
      <span className="font-semibold">{t`Gemessen:`}</span>
      <span className="tabular-nums">{readings.join(' · ')}</span>
      <span className="text-gray-500 dark:text-gray-400">
        {[observation.station.name, `${Math.round(observation.station.distance_km)} km`, timeLabel && t`${timeLabel} Uhr`].filter(Boolean).join(', ')}
      </span>
    </p>
  );
}
