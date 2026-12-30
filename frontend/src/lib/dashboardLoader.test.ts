import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Request {
	resolve: (value: never) => void;
	reject: (error: Error) => void;
}

/** Every request waits until the test answers it. */
const renames: ((weather: unknown) => void)[] = vi.hoisted(() => []);
const requests = vi.hoisted(() => ({ data: [] as Request[], weather: [] as Request[], consensus: [] as Request[], warnings: [] as Request[] }));

vi.mock('./dashboardService', () => ({ getDashboardData: () => new Promise((resolve, reject) => requests.data.push({ resolve, reject })) }));
vi.mock('./dashboardWeather', () => ({
	loadDashboardWeather: (rename: (weather: unknown) => void) => {
		renames.push(rename);
		return new Promise((resolve, reject) => requests.weather.push({ resolve, reject }));
	},
	loadDashboardConsensus: () => new Promise((resolve, reject) => requests.consensus.push({ resolve, reject })),
	loadDashboardWarnings: () => new Promise((resolve, reject) => requests.warnings.push({ resolve, reject }))
}));

import { createDashboardLoader, REFRESH_AFTER_MS } from './dashboardLoader';

async function answer(request: Request, value: unknown) {
	request.resolve(value as never);
	await vi.advanceTimersByTimeAsync(0);
}

async function fail(request: Request) {
	request.reject(new Error('weg'));
	await vi.advanceTimersByTimeAsync(0);
}

const place = (locationName: string) => ({ locationName, data: {} });
const back = () => document.dispatchEvent(new Event('visibilitychange'));

let stop: () => void;

function open(showWeather = true) {
	const loader = createDashboardLoader();
	stop = loader.start(showWeather);
	return loader;
}

beforeEach(() => {
	vi.useFakeTimers({ now: Date.parse('2026-12-23T15:00:00Z') });
	vi.spyOn(console, 'error').mockImplementation(() => {});
	Object.assign(requests, { data: [], weather: [], consensus: [], warnings: [] });
	renames.length = 0;
});

afterEach(() => {
	stop();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('createDashboardLoader', () => {
	it('nimmt einen späten Namen nur für das Wetter, das noch zu sehen ist', async () => {
		const loader = open();
		await answer(requests.weather[0], place('Mein Standort'));
		renames[0](place('Innsbruck'));
		expect(loader.getState().weather).toMatchObject({ locationName: 'Innsbruck' });
		loader.load();
		await answer(requests.weather[1], place('Freiburg'));
		renames[0](place('Bergen'));
		expect(loader.getState().weather).toMatchObject({ locationName: 'Freiburg' });
	});

	it('zeigt das Wetter sofort, Warnungen und Konsens kommen nach', async () => {
		const loader = open();
		expect(loader.getState().weatherLoading).toBe(true);
		await answer(requests.weather[0], place('Freiburg'));
		expect(loader.getState()).toMatchObject({ weatherLoading: false, weather: { locationName: 'Freiburg' }, warnings: [], consensusHours: null });
		await answer(requests.consensus[0], { hours: 1 });
		await answer(requests.warnings[0], [{ event: 'Sturm' }]);
		expect(loader.getState()).toMatchObject({ consensusHours: { hours: 1 }, warnings: [{ event: 'Sturm' }] });
	});

	it('lädt nur einmal, auch wenn die Seite zweimal startet (StrictMode)', () => {
		const loader = open();
		stop();
		stop = loader.start(true);
		expect(requests.data).toHaveLength(1);
		expect(requests.weather).toHaveLength(1);
	});

	it('fragt ohne Wettermodul kein Wetter ab und holt es nach, sobald es dazukommt', () => {
		const loader = open(false);
		expect(requests.weather).toHaveLength(0);
		expect(loader.getState().weatherLoading).toBe(false);
		stop();
		stop = loader.start(true);
		expect(requests.weather).toHaveLength(1);
	});

	it('meldet einen Fehler nur, solange es nichts zu zeigen gibt', async () => {
		const loader = open();
		await fail(requests.data[0]);
		await fail(requests.weather[0]);
		expect(loader.getState()).toMatchObject({ failed: true, weatherFailed: true, weatherLoading: false });
		loader.load();
		expect(loader.getState()).toMatchObject({ weatherFailed: false, weatherLoading: true });
		await answer(requests.data[1], { consumption: {} });
		expect(loader.getState().failed).toBe(false);
		loader.load();
		await fail(requests.data[2]);
		expect(loader.getState()).toMatchObject({ failed: false, data: { consumption: {} } });
	});

	it('ersetzt eine neuere Antwort nie durch eine ältere', async () => {
		const loader = open();
		loader.load();
		await answer(requests.weather[1], place('neu'));
		await answer(requests.data[1], { consumption: 'neu' });
		await answer(requests.weather[0], place('alt'));
		await answer(requests.data[0], { consumption: 'alt' });
		expect(loader.getState()).toMatchObject({ weather: { locationName: 'neu' }, data: { consumption: 'neu' } });
		expect(requests.consensus).toHaveLength(1);
	});

	it('wirft Konsens und Warnungen weg, die zu einem früheren Wetter gehören', async () => {
		const loader = open();
		await answer(requests.weather[0], place('alt'));
		loader.load();
		await answer(requests.weather[1], place('neu'));
		await answer(requests.consensus[0], { hours: 'alt' });
		await answer(requests.warnings[0], [{ event: 'alt' }]);
		expect(loader.getState()).toMatchObject({ consensusHours: null, warnings: [] });
	});

	it('lädt beim Zurückkommen erst nach einer Viertelstunde neu', async () => {
		open();
		back();
		expect(requests.data).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 1);
		back();
		expect(requests.data).toHaveLength(2);
		stop();
		await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 1);
		back();
		expect(requests.data).toHaveLength(2);
	});
});
