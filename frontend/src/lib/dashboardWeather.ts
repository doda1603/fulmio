// Weather of the dashboard hero: loads the default place with the same parts as
// the weather page (radar, sunshine) and derives what the hero shows.
import { authService, type User } from './authService';
import { consensusFetchOptionsFromStore, loadConsensusWeightsForLocation } from './consensusWeightsService';
import { FavoritesService } from './favoritesService';
import type { Location } from './geocodingService';
import { GeolocationService } from './geolocationService';
import { overlayNowcastOnSnapshot } from './weather/applyRadarNowcast';
import { getFeelsLikeTemperature } from './weather/astronomy';
import { prepareWeatherDataForCache, restoreWeatherDataFromCache } from './weather/cacheSerialization';
import { buildConditions, type Conditions } from './weather/currentConditions';
import { buildHourlyOnly, type HourlyMiniTimelinePoint } from './weather/hourlyMiniTimeline';
import { hereAt, nameOf } from './weather/herePlace';
import { WEATHER_MODEL_OPTIONS } from './weather/models';
import { fetchOfficialWarnings, type OfficialWeatherWarning } from './weather/officialWarnings';
import { withRadarNowcast } from './weather/radarNowcast';
import { buildNextHoursOutlook, type NextHoursOutlook } from './weather/simpleForecast';
import { withConsensusHours } from './weather/simpleHours';
import { celestialPosition, skySceneFor, type CelestialPosition, type SkyScene } from './weather/skyScene';
import { loadConsensusHours, saveConsensusHours, shortConsensusHours } from './weather/storedConsensusHours';
import { applySunshine, fetchSunshine } from './weather/sunshine';
import { findDailyIndexByDateKey, finiteOrNull, getDateKeyInTimezone } from './weather/utils';
import { buildVirtualCurrent, getSelectedDayIndex, resolveHourIndexForSlot } from './weather/virtualCurrent';
import { WeatherService, type WeatherData } from './weatherService';

export interface DashboardWeather {
	data: WeatherData;
	locationName: string;
}

const CACHE_KEY = 'dashboard_weather_cache';
const CACHE_TTL = 15 * 60 * 1000;
const WARNINGS_TIMEOUT_MS = 8000;
/** How long the finished weather waits for the name of the place */
const NAME_PATIENCE_MS = 500;
/** As on the weather page, so both use the same cache */
const CONSENSUS_DAYS = 14;

/** Hours of the curve in the hero, more do not fit even on wide screens. */
export const HERO_HOURS = 14;

interface CachedWeather extends DashboardWeather {
	timestamp: number;
	/** Account and model that it was loaded for */
	owner: string;
}

/** Model of the weather page, otherwise even "Jetzt" and the next hours would differ from it */
function modelOf(user: User | null): string | undefined {
	const stored = user?.weather_model;
	return WEATHER_MODEL_OPTIONS.some((m) => m.id === stored) ? stored : undefined;
}

/**
 * sessionStorage survives signing out and in within the same tab: the weather only applies to the same account,
 * and a different model counts right away instead of only after expiry.
 */
function cacheOwner(): string {
	const user = authService.getUser();
	return `${user?.id ?? ''}|${modelOf(user) ?? ''}`;
}

function readCache(): DashboardWeather | null {
	if (typeof sessionStorage === 'undefined') return null;
	try {
		const raw = sessionStorage.getItem(CACHE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as CachedWeather;
		if (Date.now() - parsed.timestamp < CACHE_TTL && parsed.owner === cacheOwner()) {
			return {
				data: restoreWeatherDataFromCache(parsed.data) as WeatherData,
				locationName: parsed.locationName
			};
		}
		sessionStorage.removeItem(CACHE_KEY);
	} catch {
		// Broken cache: reload
	}
	return null;
}

function remember(weather: DashboardWeather): DashboardWeather {
	if (typeof sessionStorage === 'undefined') return weather;
	try {
		const entry: CachedWeather = {
			data: prepareWeatherDataForCache(weather.data) as WeatherData,
			locationName: weather.locationName,
			timestamp: Date.now(),
			owner: cacheOwner()
		};
		sessionStorage.setItem(CACHE_KEY, JSON.stringify(entry));
	} catch {
		// Storage full: works without a cache too
	}
	return weather;
}

async function loadMerged(location: Location, model: string | undefined): Promise<WeatherData> {
	const data = await WeatherService.fetchWeatherForLocation(location, { force: true, model });
	const [merged, sunshine] = await Promise.all([
		withRadarNowcast(data),
		fetchSunshine(data.location.latitude, data.location.longitude)
	]);
	return applySunshine(merged, sunshine);
}

async function loadFavorite(model: string | undefined): Promise<DashboardWeather | null> {
	// The backend reports 404 if no favorite is marked as default (older data),
	// although there are favorites. Then take the first one, as the weather page does too.
	let favorite = await FavoritesService.getDefaultFavorite();
	if (!favorite) {
		const favorites = await FavoritesService.getFavorites();
		favorite = favorites.find((f) => f.isDefault) ?? favorites[0] ?? null;
	}
	if (!favorite) return null;
	return {
		data: await loadMerged(favorite.location, model),
		locationName: favorite.nickname || favorite.location.name
	};
}

/** Shows weather that is there already once more, now with the name of its place */
type Rename = (weather: DashboardWeather) => void;

async function loadFresh(rename: Rename): Promise<DashboardWeather | null> {
	const user = await authService.getCurrentUser();
	const model = modelOf(user);
	if (user?.use_gps_default && GeolocationService.isAvailable()) {
		try {
			const pos = await GeolocationService.getCurrentPosition({ highAccuracy: false, timeout: 3000 });
			const place = hereAt(pos.latitude, pos.longitude);
			// Usually there long before the weather. A slow answer must not hold it up
			const naming = nameOf(place);
			const data = await loadMerged(place, model);
			const named = await Promise.race([naming, new Promise<null>((resolve) => setTimeout(resolve, NAME_PATIENCE_MS, null))]);
			if (named) return remember({ data, locationName: named.name });
			// Without its name it is not remembered, otherwise it would stay without one until the entry is too old
			void naming.then((late) => late && rename(remember({ data, locationName: late.name })));
			return { data, locationName: place.name };
		} catch (e) {
			console.warn('[Dashboard] GPS failed, falling back to default favorite:', e);
		}
	}
	const favorite = await loadFavorite(model);
	return favorite && remember(favorite);
}

/** Weather of the default place, null without a default place. `rename` hears of a name that comes later. */
export async function loadDashboardWeather(rename: Rename = () => {}): Promise<DashboardWeather | null> {
	return readCache() ?? (await loadFresh(rename));
}

/**
 * Hours of the weather page from the consensus (`buildConsensusHourly`) along with its daily values, for
 * `weatherNow`. The ones stored by the weather page come first: at Open-Meteo the consensus counts as about
 * 260 requests. Null if it cannot be had, then the hero stays with the model.
 */
export async function loadDashboardConsensus(weather: DashboardWeather): Promise<WeatherData | null> {
	const { data, locationName } = weather;
	const { latitude, longitude, elevation } = data.location;
	try {
		const stored = await loadConsensusHours(data.location);
		if (stored) return stored;
		await loadConsensusWeightsForLocation(latitude, longitude, locationName, elevation);
		const consensus = await WeatherService.fetchConsensusData(
			latitude,
			longitude,
			consensusFetchOptionsFromStore({ days: CONSENSUS_DAYS })
		);
		const hours = await WeatherService.fetchConsensusHourly(data, consensus, CONSENSUS_DAYS);
		if (!hours) return null;
		void saveConsensusHours(hours, consensus);
		return shortConsensusHours(hours, consensus, new Date());
	} catch (e) {
		console.warn('[Dashboard] Konsens nicht geladen:', e);
		return null;
	}
}

/** Official warnings for the place; without a response the hero stays without a warning. */
export async function loadDashboardWarnings(data: WeatherData): Promise<OfficialWeatherWarning[]> {
	try {
		return await fetchOfficialWarnings(
			data.location.latitude,
			data.location.longitude,
			undefined,
			WARNINGS_TIMEOUT_MS
		);
	} catch {
		return [];
	}
}

export interface WeatherNow {
	temperature: number;
	feelsLike: number;
	conditions: Conditions;
	scene: SkyScene;
	/** Sun or moon at this moment, for the hero's sky */
	celestial: CelestialPosition;
	outlook: NextHoursOutlook | null;
	/** Sunshine hours of today from the mix */
	sunHours: number | null;
	points: HourlyMiniTimelinePoint[];
}

function sunHoursToday(data: WeatherData, now: Date): number | null {
	const i = findDailyIndexByDateKey(data, getDateKeyInTimezone(now, data.location.timezone));
	const seconds = i >= 0 ? finiteOrNull(data.daily.sunshineDuration?.[i]) : null;
	return seconds === null ? null : seconds / 3600;
}

/**
 * State right now, with the same building blocks as the hero card of the weather page. With `consensusHours`,
 * curve, outlook and sunshine hours come from the consensus, "Jetzt" stays measurement and radar.
 */
export function weatherNow(
	view: WeatherData,
	now: Date,
	consensusHours: WeatherData | null = null
): WeatherNow {
	const hourIndex = resolveHourIndexForSlot(view, null, now);
	const data = withConsensusHours(view, consensusHours, hourIndex);
	// The sunshine mix beats the consensus, as in the daily list
	const sunSource = consensusHours && data !== view && !view.sunshine ? consensusHours : view;
	const current = overlayNowcastOnSnapshot(data, buildVirtualCurrent(data, null), now);
	const conditions = buildConditions(data, current, hourIndex);
	const dayIndex = getSelectedDayIndex(data, hourIndex);
	return {
		temperature: current.temperature,
		feelsLike: getFeelsLikeTemperature(current.temperature, current.windSpeed, current.humidity).feelsLike,
		conditions,
		scene: skySceneFor(data, current, conditions, hourIndex, dayIndex),
		celestial: celestialPosition(
			current.time,
			data.daily.sunrise?.[dayIndex] ?? null,
			data.daily.sunset?.[dayIndex] ?? null,
			conditions.isDay
		),
		outlook: buildNextHoursOutlook(data, now),
		sunHours: sunHoursToday(sunSource, now),
		points: buildHourlyOnly(data, HERO_HOURS, now)
	};
}
