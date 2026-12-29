import { useEffect, useState } from 'react';
import { compareDays, fetchDayHighs, type DayHighs } from '$lib/weather/yesterdayCompare';

interface Props {
  lat: number;
  lon: number;
}

export function YesterdayNote({ lat, lon }: Props) {
  const placeKey = `${lat},${lon}`;
  // The answer carries its place, so the sentence of the last one is gone at once
  const [answer, setAnswer] = useState<{ key: string; highs: DayHighs | null } | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchDayHighs(lat, lon, ctrl.signal).then((highs) => {
      if (!ctrl.signal.aborted) setAnswer({ key: placeKey, highs });
    });
    return () => ctrl.abort();
  }, [placeKey, lat, lon]);

  const sentence = compareDays(answer?.key === placeKey ? answer.highs : null);

  if (!sentence) return null;
  return (
    <p className="rounded-2xl bg-white/60 px-3 py-2 text-xs text-gray-700 dark:bg-zinc-900/50 dark:text-gray-200">
      {sentence}
    </p>
  );
}
