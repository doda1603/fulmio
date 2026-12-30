import { beforeEach, describe, expect, it, vi } from 'vitest';

const getDefaultFavorite = vi.fn();
const getFavorites = vi.fn();
const fetchWeatherForLocation = vi.fn();
const fetchConsensusData = vi.fn();
const fetchConsensusHourly = vi.fn();
const loadConsensusHours = vi.fn();
const saveConsensusHours = vi.fn();
const getCurrentUser = vi.fn();
const getUser = vi.fn();
const nameOf = vi.fn();

vi.mock('./favoritesService', () => ({
	FavoritesService: {
		getDefaultFavorite: (...args: unknown[]) => getDefaultFavorite(...args),
		getFavorites: (...args: unknown[]) => getFavorites(...args)
	}
}));

vi.mock('./authService', () => ({
	authService: { getCurrentUser: () => getCurrentUser(), getUser: () => getUser() }
}));

vi.mock('./geolocationService', () => ({
	GeolocationService: { isAvailable: () => true, getCurrentPosition: async () => ({ latitude: 47.27, longitude: 11.4 }) }
}));

vi.mock('./weather/herePlace', async (original) => ({
	...(await original<typeof import('./weather/herePlace')>()),
	nameOf: (...args: unknown[]) => nameOf(...args)
}));

vi.mock('./weatherService', () => ({
	WeatherService: {
		fetchWeatherForLocation: (...args: unknown[]) => fetchWeatherForLocation(...args),
		fetchConsensusData: (...args: unknown[]) => fetchConsensusData(...args),
		fetchConsensusHourly: (...args: unknown[]) => fetchConsensusHourly(...args)
	}
}));

vi.mock('./consensusWeightsService', () => ({
	loadConsensusWeightsForLocation: () => Promise.resolve(),
	consensusFetchOptionsFromStore: (extra: object) => ({ ...extra, weightSegments: undefined })
}));

vi.mock('./weather/storedConsensusHours', async (original) => ({
	...(await original<typeof import('./weather/storedConsensusHours')>()),
	loadConsensusHours: (...args: unknown[]) => loadConsensusHours(...args),
	saveConsensusHours: (...args: unknown[]) => saveConsensusHours(...args)
}));

vi.mock('./weather/radarNowcast', () => ({
	withRadarNowcast: (data: unknown) => Promise.resolve(data)
}));

vi.mock('./weather/sunshine', async (original) => ({
	...(await original<typeof import('./weather/sunshine')>()),
	fetchSunshine: () => Promise.resolve(null),
	applySunshine: (data: unknown) => data
}));

import { loadDashboardConsensus, loadDashboardWeather, weatherNow } from './dashboardWeather';
import type { WeatherData } from './weather/types';
import { zonedMidnight } from './weather/utils';

function favorite(id: string, name: string) {
	return {
		id,
		location: {
			id: 0,
			name,
			latitude: 48,
			longitude: 7.8,
			elevation: 278,
			timezone: 'Europe/Berlin',
			feature_code: '',
			country_code: 'DE',
			country: 'Deutschland'
		},
		addedAt: new Date('2026-12-01T00:00:00Z'),
		nickname: undefined,
		isDefault: false
	};
}

describe('loadDashboardWeather', () => {
	beforeEach(() => {
		sessionStorage.clear();
		vi.clearAllMocks();
		getCurrentUser.mockResolvedValue(null);
		getUser.mockReturnValue(null);
		fetchWeatherForLocation.mockResolvedValue({
			location: {
				latitude: 48,
				longitude: 7.8,
				timezone: 'Europe/Berlin',
				timezoneAbbreviation: 'CET'
			}
		});
	});

	it('nimmt den Standard-Favoriten', async () => {
		getDefaultFavorite.mockResolvedValue({ ...favorite('f1', 'Freiburg'), isDefault: true });
		const result = await loadDashboardWeather();
		expect(result?.locationName).toBe('Freiburg');
		expect(getFavorites).not.toHaveBeenCalled();
	});

	it('nimmt den ersten Favoriten, wenn keiner als Standard markiert ist', async () => {
		getDefaultFavorite.mockResolvedValue(null);
		getFavorites.mockResolvedValue([favorite('f1', 'Freiburg'), favorite('f2', 'Berlin')]);
		const result = await loadDashboardWeather();
		expect(result?.locationName).toBe('Freiburg');
		expect(fetchWeatherForLocation).toHaveBeenCalledTimes(1);
	});

	it('nennt den eigenen Standort beim Namen und merkt ihn sich', async () => {
		fetchWeatherForLocation.mockResolvedValue(weather(9, 6));
		getCurrentUser.mockResolvedValue({ use_gps_default: true });
		nameOf.mockResolvedValue({ name: 'Innsbruck' });
		expect((await loadDashboardWeather())?.locationName).toBe('Innsbruck');
		expect(fetchWeatherForLocation.mock.calls[0][0]).toMatchObject({ latitude: 47.27, longitude: 11.4 });
		expect((await loadDashboardWeather())?.locationName).toBe('Innsbruck');
		expect(fetchWeatherForLocation).toHaveBeenCalledTimes(1);
		expect(getDefaultFavorite).not.toHaveBeenCalled();
	});

	it('wartet nicht auf einen Namen, der spät kommt, und zeigt ihn dann', async () => {
		fetchWeatherForLocation.mockResolvedValue(weather(9, 6));
		getCurrentUser.mockResolvedValue({ use_gps_default: true });
		let answer!: (place: { name: string } | null) => void;
		nameOf.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const renamed = vi.fn();
		expect((await loadDashboardWeather(renamed))?.locationName).toBe('Mein Standort');
		// Not remembered without a name
		expect(sessionStorage.length).toBe(0);
		answer({ name: 'Innsbruck' });
		await vi.waitFor(() => expect(renamed).toHaveBeenCalledTimes(1));
		expect(renamed.mock.calls[0][0]).toMatchObject({ locationName: 'Innsbruck' });
		expect((await loadDashboardWeather())?.locationName).toBe('Innsbruck');
		expect(fetchWeatherForLocation).toHaveBeenCalledTimes(1);
	});

	it('lädt mit dem Modell der Wetterseite, ein unbekanntes zählt nicht', async () => {
		getDefaultFavorite.mockResolvedValue({ ...favorite('f1', 'Freiburg'), isDefault: true });
		getCurrentUser.mockResolvedValue({ weather_model: 'ecmwf_ifs' });
		await loadDashboardWeather();
		expect(fetchWeatherForLocation.mock.calls[0][1]).toMatchObject({ model: 'ecmwf_ifs' });

		sessionStorage.clear();
		getCurrentUser.mockResolvedValue({ weather_model: 'gibt_es_nicht' });
		await loadDashboardWeather();
		expect(fetchWeatherForLocation.mock.calls[1][1].model).toBeUndefined();
	});

	it('merkt sich das Wetter nur für dasselbe Konto und Modell', async () => {
		getDefaultFavorite.mockResolvedValue({ ...favorite('f1', 'Freiburg'), isDefault: true });
		fetchWeatherForLocation.mockImplementation(async () => weather(9, 6));
		const visit = async (user: object) => {
			getUser.mockReturnValue(user);
			getCurrentUser.mockResolvedValue(user);
			await loadDashboardWeather();
			return fetchWeatherForLocation.mock.calls.length;
		};
		expect(await visit({ id: 'anna' })).toBe(1);
		expect(await visit({ id: 'anna' })).toBe(1);
		expect(await visit({ id: 'anna', weather_model: 'ecmwf_ifs' })).toBe(2);
		expect(await visit({ id: 'ben', weather_model: 'ecmwf_ifs' })).toBe(3);
	});

	it('gibt null zurück, wenn es gar keine Favoriten gibt', async () => {
		getDefaultFavorite.mockResolvedValue(null);
		getFavorites.mockResolvedValue([]);
		expect(await loadDashboardWeather()).toBeNull();
		expect(fetchWeatherForLocation).not.toHaveBeenCalled();
	});
});

const TZ = 'Europe/Berlin';
const KEYS = ['2026-12-22', '2026-12-23'];
const MIDNIGHT = zonedMidnight(KEYS[0], TZ).getTime();
const NOW = new Date(MIDNIGHT + 10.5 * 3600_000);

/** Two overcast days with a constant temperature */
function weather(temperature: number, sunHours: number): WeatherData {
	const hours = 48;
	const hf = (v: number) => new Float32Array(hours).fill(v);
	return {
		location: { latitude: 48, longitude: 7.8, elevation: 278, timezone: TZ, timezoneAbbreviation: 'CET' },
		current: {
			time: NOW, temperature, humidity: 80, isDay: true, precipitation: 0, rain: 0, showers: 0, snowfall: 0,
			cloudCover: 100, windSpeed: 5, windDirection: 200, windGusts: 10, surfacePressure: 1015, weatherCode: 3
		},
		hourly: {
			time: Array.from({ length: hours }, (_, i) => new Date(MIDNIGHT + i * 3600_000)),
			temperature: hf(temperature), humidity: hf(80), precipitation: hf(0), rain: hf(0), showers: hf(0),
			snowfall: hf(0), precipitationProbability: hf(5), cloudCover: hf(100), windSpeed: hf(5),
			windDirection: hf(200), windGusts: hf(10), isDay: hf(1), weatherCode: hf(3)
		},
		daily: {
			time: KEYS.map((k) => zonedMidnight(k, TZ)),
			dateKey: [...KEYS],
			sunshineDuration: new Float32Array(2).fill(sunHours * 3600),
			sunrise: KEYS.map((k) => new Date(zonedMidnight(k, TZ).getTime() + 8 * 3600_000)),
			sunset: KEYS.map((k) => new Date(zonedMidnight(k, TZ).getTime() + 17 * 3600_000))
		}
	} as unknown as WeatherData;
}

describe('weatherNow', () => {
	it('nimmt Kurve, Ausblick und Sonne aus dem Konsens, „Jetzt“ bleibt', () => {
		const consensus = weather(3, 1);
		for (const i of [17, 18, 19]) {
			consensus.hourly.precipitation![i] = 1;
			consensus.hourly.rain![i] = 1;
			consensus.hourly.precipitationProbability![i] = 80;
		}
		const view = weather(9, 6);
		const model = weatherNow(view, NOW);
		expect(model.outlook?.text).toBe('Die nächsten 12 Stunden trocken');
		expect(model.sunHours).toBe(6);

		const mixed = weatherNow(view, NOW, consensus);
		expect(mixed.temperature).toBe(9);
		expect(mixed.points[0].temperature).toBe(9);
		expect(mixed.points[5].temperature).toBe(3);
		expect(mixed.outlook?.text).toBe('Ab 17 Uhr Regen');
		expect(mixed.sunHours).toBe(1);
	});

	it('behält den Sonnen-Mix und lässt Stunden eines anderen Orts weg', () => {
		const view = { ...weather(9, 6), sunshine: {} } as WeatherData;
		expect(weatherNow(view, NOW, weather(3, 1)).sunHours).toBe(6);

		const elsewhere = weather(3, 1);
		elsewhere.location = { ...elsewhere.location, latitude: 60 };
		const now = weatherNow(weather(9, 6), NOW, elsewhere);
		expect(now.points[5].temperature).toBe(9);
		expect(now.sunHours).toBe(6);
	});
});

describe('Sturm auf dem Dashboard', () => {
	it('zeigt „Jetzt“ auch mit einem Modell ohne Böen Sturm', () => {
		// ECMWF AIFS delivers no gusts at all, the hour brings them along from the consensus
		const view = weather(9, 6);
		view.current.windGusts = Number.NaN;
		view.hourly.windGusts!.fill(Number.NaN);
		const consensus = weather(9, 6);
		consensus.hourly.windGusts!.fill(74);
		const now = weatherNow(view, NOW, consensus);
		expect(now.conditions.icon).toContain('/weathericons/sturm');
		expect(now.points.every((p) => p.icon.includes('/weathericons/sturm'))).toBe(true);
	});
});

describe('loadDashboardConsensus', () => {
	const shown = () => ({ data: weather(9, 6), locationName: 'Freiburg' });

	beforeEach(() => {
		vi.clearAllMocks();
		loadConsensusHours.mockResolvedValue(null);
	});

	it('nimmt die Stunden der Wetterseite und lädt dann nichts', async () => {
		const stored = weather(3, 1);
		loadConsensusHours.mockResolvedValue(stored);
		expect(await loadDashboardConsensus(shown())).toBe(stored);
		expect(fetchConsensusData).not.toHaveBeenCalled();
	});

	it('lädt den Konsens sonst selbst und legt ihn ab', async () => {
		const consensus = { days: [{ date: KEYS[0], sunshineHours: 2 }], isComplete: true };
		const hours = weather(3, 1);
		fetchConsensusData.mockResolvedValue(consensus);
		fetchConsensusHourly.mockResolvedValue(hours);
		const result = await loadDashboardConsensus(shown());
		expect(fetchConsensusData).toHaveBeenCalledWith(48, 7.8, expect.objectContaining({ days: 14 }));
		expect(saveConsensusHours).toHaveBeenCalledWith(hours, consensus);
		expect(result?.daily.sunshineDuration?.[0]).toBe(2 * 3600);
	});

	it('gibt null zurück, wenn der Konsens nicht zu haben ist', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		fetchConsensusData.mockRejectedValue(new Error('429'));
		expect(await loadDashboardConsensus(shown())).toBeNull();
		expect(saveConsensusHours).not.toHaveBeenCalled();
		warn.mockRestore();
	});
});
