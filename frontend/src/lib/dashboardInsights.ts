// Small derived values for the dashboard: greeting, the sky without weather
// data and hints for today.
import { t } from '@lingui/core/macro';
import type { DashboardData } from './dashboardService';
import type { IconName } from './icons/glyphs';
import { buildSkyScene, celestialPosition, type CelestialPosition, type SkyScene } from './weather/skyScene';

export function greetingFor(hour: number): string {
	if (hour < 5) return t`Gute Nacht`;
	if (hour < 11) return t`Guten Morgen`;
	if (hour < 18) return t`Guten Tag`;
	return t`Guten Abend`;
}

/** Without weather the hero's sky follows the clock: sunrise at 7, sunset at 19. */
function nominalSun(now: Date) {
	const at = (hour: number) => {
		const d = new Date(now);
		d.setHours(hour, 0, 0, 0);
		return d;
	};
	const hour = now.getHours();
	return { isDay: hour >= 7 && hour < 19, sunrise: at(7), sunset: at(19) };
}

/** Sky for the hero while weather is loading or switched off: only the time of day counts. */
export function timeOfDayScene(now: Date): SkyScene {
	const { isDay, sunrise, sunset } = nominalSun(now);
	return buildSkyScene({
		time: now,
		isDay,
		cloudCover: 20,
		precipitation: 0,
		snowfall: 0,
		weatherCode: null,
		thunderstormProbability: null,
		sunrise,
		sunset,
		recentPrecipitation: 0
	});
}

/** Sun or moon for that sky, on the same nominal times. */
export function timeOfDayCelestial(now: Date): CelestialPosition {
	const { isDay, sunrise, sunset } = nominalSun(now);
	return celestialPosition(now, sunrise, sunset, isDay);
}

export interface TodayHint {
	id: string;
	/** Phosphor icon, as in the module selection */
	glyph: IconName;
	title: string;
	detail: string;
	href: string;
}

const METER_READING_DUE_DAYS = 30;

/** What is waiting for the user today. Nothing due means no hints at all. */
export function buildTodayHints(data: DashboardData | null, _now: Date = new Date()): TodayHint[] {
	if (!data) return [];
	const hints: TodayHint[] = [];

	const sinceReading = data.consumption?.days_since_last;
	if (sinceReading != null && sinceReading >= METER_READING_DUE_DAYS) {
		hints.push({
			id: 'consumption',
			glyph: 'gauge',
			title: t`Zähler ablesen`,
			detail: t`Letzte Ablesung vor ${sinceReading} Tagen`,
			href: '/verbrauch'
		});
	}

	return hints;
}
