import { useEffect, useState } from 'react';
import { useStore } from '$lib/react/useStore';
import { loadClimateBaseline, type ClimateBaseline } from '$lib/weather/climateBaseline';
import { minuteClock } from '$lib/weather/clock';
import {
  climateDelta,
  climateSentence,
  fetchDayHighShifts,
  noteDay,
  shiftSentence,
  type DayHighShift,
} from '$lib/weather/outlookNote';
import type { WeatherData } from '$lib/weather/types';

interface Props {
  weatherData: WeatherData;
}

/**
 * "Heute ist es 5 Grad wärmer, als es hier Ende Dezember üblich ist." and whether the forecast
 * has just been revised. If neither is notable, nothing is shown here.
 */
export function OutlookNote({ weatherData }: Props) {
  const now = useStore(minuteClock);
  const { latitude: lat, longitude: lon, timezone: tz } = weatherData.location;
  const placeKey = `${lat},${lon}`;

  // Both answers carry their place, so a new one hides the old ones by itself
  const [normal, setNormal] = useState<{ key: string; value: ClimateBaseline | null } | null>(null);
  const [shifts, setShifts] = useState<{ key: string; value: Map<string, DayHighShift> | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadClimateBaseline(lat, lon).then((value) => {
      if (!cancelled) setNormal({ key: placeKey, value });
    });
    void fetchDayHighShifts(lat, lon, tz).then((value) => {
      if (!cancelled) setShifts({ key: placeKey, value });
    });
    return () => {
      cancelled = true;
    };
  }, [placeKey, lat, lon, tz]);

  const day = noteDay(now, tz);
  const climate =
    normal?.key === placeKey && normal.value
      ? climateSentence(climateDelta(weatherData, day.dateKey, normal.value), day)
      : null;
  const shift = shifts?.key === placeKey ? shiftSentence(shifts.value?.get(day.dateKey), day) : null;
  const text = [climate, shift].filter(Boolean).join(' ');

  if (!text) return null;
  return (
    <p className="rounded-2xl bg-white/60 px-3 py-2 text-xs text-gray-700 dark:bg-zinc-900/50 dark:text-gray-200">
      {text}
    </p>
  );
}
