import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../config';
import { neverCached } from '../pwa/apiRoutes';
import type { WeatherData } from '../weatherService';
import { hereAt, nameOf, withPlace } from './herePlace';

const net = vi.fn<typeof fetch>();
const answer = (body: object, status = 200) => net.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
	vi.stubGlobal('fetch', net);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
	net.mockReset();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const innsbruck = { ...hereAt(47.2692, 11.4041), name: 'Innsbruck', country_code: 'AT', country: 'Österreich', admin1_name: 'Tirol' };

describe('nameOf', () => {
	it('fragt nur den eigenen Server, auf rund 100 m genau', async () => {
		answer({ name: 'Innsbruck', region: 'Tirol', country_code: 'AT' });
		const place = hereAt(47.269212, 11.404102);
		expect(await nameOf(place)).toEqual({ ...place, name: 'Innsbruck', country_code: 'AT', country: 'Österreich', admin1: 'Tirol', admin1_name: 'Tirol' });
		expect(net).toHaveBeenCalledTimes(1);
		expect(net.mock.calls[0][0]).toBe(`${config.apiBaseUrl}/weather/place?lat=47.269&lon=11.404&lang=de`);
	});

	it('bleibt ohne Namen auf See, ohne Verbindung und bei einem Fehler', async () => {
		const place = hereAt(55.5, 4);
		answer({});
		expect(await nameOf(place)).toBeNull();
		answer({ error: 'offline' }, 503);
		expect(await nameOf(place)).toBeNull();
		net.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		expect(await nameOf(place)).toBeNull();
	});
});

describe('hereAt', () => {
	it('beginnt ohne Namen, statt Koordinaten zu zeigen', () => {
		expect(hereAt(47.2692, 11.4041)).toMatchObject({ name: 'Mein Standort', latitude: 47.2692, longitude: 11.4041, country_code: '', country: '' });
	});

	it('behält den Namen, solange sich jemand kaum bewegt hat', () => {
		expect(hereAt(47.272, 11.41, innsbruck)).toEqual({ ...innsbruck, latitude: 47.272, longitude: 11.41 });
		expect(hereAt(47.3, 11.6, innsbruck).name).toBe('Mein Standort');
		expect(hereAt(47.2692, 11.4041, { ...innsbruck, country_code: '' }).name).toBe('Mein Standort');
	});
});

it('gibt der Vorhersage Name, Land und Region des Orts', () => {
	const data = { location: { latitude: 47.27, longitude: 11.4, timezone: 'Europe/Vienna', name: 'Mein Standort' }, fetchedAt: 1 } as WeatherData;
	expect(withPlace(data, innsbruck)).toEqual({ ...data, location: { ...data.location, name: 'Innsbruck', country: 'Österreich', region: 'Tirol', regionType: 'Bundesland' } });
	expect(withPlace(data, hereAt(47.27, 11.4)).location).toMatchObject({ name: 'Mein Standort', region: undefined });
});

it('nimmt den Namen auch ohne Verbindung aus einer Kopie', () => {
	expect(neverCached('/api/weather/place')).toBe(false);
});
