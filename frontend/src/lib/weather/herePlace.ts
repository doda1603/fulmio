import { t } from '@lingui/core/macro';
import { config } from '../config';
import { GeocodingService, regionOf, type Location } from '../geocodingService';
import { language, locale } from '../i18n/language';
import { afterBackendWake } from '../net/backendWake';
import type { WeatherData } from '../weatherService';

/**
 * The place somebody is at. The weather only needs its coordinates, so nothing waits for the name:
 * the place begins without one, and `nameOf` asks our own server, which has a list of places
 * (backend/internal/places). No other service learns where somebody is.
 */

const TIMEOUT_MS = 8000;
/** So close, the place is still called the same until the server has answered */
const SAME_NAME_KM = 1;

/** Only a place from the list has a country */
const isNamed = (place: Location): boolean => place.country_code !== '';

/** `last`: the place shown before. Whoever has hardly moved keeps its name instead of seeing it disappear for a moment. */
export function hereAt(latitude: number, longitude: number, last?: Location | null): Location {
	if (last && isNamed(last) && GeocodingService.calculateDistance(latitude, longitude, last.latitude, last.longitude) <= SAME_NAME_KM) return { ...last, latitude, longitude };
	// The forecast brings height and time zone along
	return { id: Date.now(), name: t`Mein Standort`, latitude, longitude, elevation: 0, feature_code: 'GPS', country_code: '', timezone: 'Europe/Berlin', country: '' };
}

const COUNTRIES = new Intl.DisplayNames(locale, { type: 'region' });

/** The same place with its name. Null if the server does not answer or knows none, at sea for example. */
export async function nameOf(place: Location): Promise<Location | null> {
	// About 100 m, the name needs no more
	const query = new URLSearchParams({ lat: place.latitude.toFixed(3), lon: place.longitude.toFixed(3), lang: language });
	try {
		const response = await afterBackendWake(() => fetch(`${config.apiBaseUrl}/weather/place?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) }));
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const { name, region, country_code } = (await response.json()) as { name?: string; region?: string; country_code?: string };
		if (!name || !country_code) return null;
		return { ...place, name, country_code, country: COUNTRIES.of(country_code) ?? country_code, admin1: region || undefined, admin1_name: region || undefined };
	} catch (error) {
		console.warn('Ortsname nicht geladen:', error);
		return null;
	}
}

/** The forecast carries the name of its place as well, for the warnings abroad and for sharing. */
export const withPlace = (data: WeatherData, place: Location): WeatherData => ({ ...data, location: { ...data.location, name: place.name, country: place.country, ...regionOf(place) } });
