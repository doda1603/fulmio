/**
 * What the dashboard loads: the numbers of the modules from the backend, and the weather of
 * the default place in three steps (model, then warnings and the consensus hours). Without
 * markup, the page subscribes to it.
 */
import { getDashboardData, type DashboardData } from './dashboardService';
import { loadDashboardConsensus, loadDashboardWarnings, loadDashboardWeather, type DashboardWeather } from './dashboardWeather';
import type { OfficialWeatherWarning } from './weather/officialWarnings';
import type { WeatherData } from './weather/types';

/** After this long in the background the numbers count as outdated. */
export const REFRESH_AFTER_MS = 15 * 60_000;

export interface DashboardState {
	data: DashboardData | null;
	/** Nothing to show, and the last attempt failed. */
	failed: boolean;
	/** Null without a default place. */
	weather: DashboardWeather | null;
	/** Consensus hours of the weather page. Until they arrive the hero uses the model. */
	consensusHours: WeatherData | null;
	warnings: OfficialWeatherWarning[];
	weatherLoading: boolean;
	weatherFailed: boolean;
}

export type DashboardLoader = ReturnType<typeof createDashboardLoader>;

export function createDashboardLoader() {
	let state: DashboardState = {
		data: null,
		failed: false,
		weather: null,
		consensusHours: null,
		warnings: [],
		weatherLoading: true,
		weatherFailed: false
	};
	const listeners = new Set<() => void>();
	let withWeather = false;
	let loadedAt = 0;
	let loads = 0;
	/** Load the numbers and the weather on screen are from. An answer never replaces a newer one. */
	let dataFrom = 0;
	let weatherFrom = 0;

	function set(change: Partial<DashboardState>) {
		state = { ...state, ...change };
		for (const listener of listeners) listener();
	}

	async function loadData(load: number) {
		try {
			const data = await getDashboardData();
			if (load < dataFrom) return;
			dataFrom = load;
			set({ data, failed: false });
		} catch (e) {
			console.error('Failed to load dashboard data:', e);
			set({ failed: !state.data });
		}
	}

	async function loadWeather(load: number) {
		set({ weatherLoading: !state.weather, weatherFailed: false });
		try {
			// What belongs to this weather, as long as it is still the one on screen
			const isShown = () => load === weatherFrom;
			const weather = await loadDashboardWeather((named) => isShown() && set({ weather: named }));
			if (load < weatherFrom) return;
			weatherFrom = load;
			set({ weather, weatherLoading: false });
			if (!weather) return set({ warnings: [], consensusHours: null });
			void loadDashboardConsensus(weather).then((consensusHours) => {
				if (consensusHours && isShown()) set({ consensusHours });
			});
			const warnings = await loadDashboardWarnings(weather.data);
			if (isShown()) set({ warnings });
		} catch (e) {
			console.error('Failed to load dashboard weather:', e);
			set({ weatherLoading: false, weatherFailed: true });
		}
	}

	function load() {
		loadedAt = Date.now();
		loads += 1;
		void loadData(loads);
		if (withWeather) void loadWeather(loads);
	}

	function refreshWhenBack() {
		if (document.visibilityState === 'visible' && Date.now() - loadedAt > REFRESH_AFTER_MS) load();
	}

	return {
		getState: () => state,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		/** Everything again, for "Erneut versuchen". */
		load,
		/** Loads once, then again when the user returns after a while. The returned function ends that. */
		start(showWeather: boolean): () => void {
			const weatherIsNew = showWeather && !withWeather;
			withWeather = showWeather;
			if (!loads || weatherIsNew) load();
			if (!showWeather) set({ weatherLoading: false });
			document.addEventListener('visibilitychange', refreshWhenBack);
			return () => document.removeEventListener('visibilitychange', refreshWhenBack);
		}
	};
}
