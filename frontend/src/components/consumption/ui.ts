// Shared class strings for the Verbrauchstracker, so cards, inputs and
// buttons look the same across all of its views and sheets.
import type { MeterType } from '$lib/consumptionService';

export type MeterTab = 'overview' | 'readings' | 'solar' | 'prices';

export const card =
	'rounded-3xl border border-white/70 bg-white/85 shadow-sm backdrop-blur dark:border-gray-800 dark:bg-gray-900/75';

export const cardHeader = 'flex items-center justify-between gap-3 px-4 pt-4 sm:px-5';

export const cardTitle = 'text-sm font-semibold text-gray-900 dark:text-gray-100';

/** 16px text so iOS doesn't zoom into the field. */
export const input =
	'w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base text-gray-900 placeholder:text-gray-400 transition focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:placeholder:text-gray-500';

/**
 * iOS draws date fields itself and wider than their width, they stuck out over the edge
 * of the screen. Without the native look they fit, and a tap still opens the calendar.
 */
const fitOnIos = 'supports-[-webkit-touch-callout:none]:appearance-none';

export const dateInput = `${input} ${fitOnIos}`;

/** Month or week next to the range buttons. */
export const pickerInput = `rounded-xl border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 ${fitOnIos}`;

export const label = 'mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400';

export const btnPrimary =
	'inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-amber-500/20 transition hover:shadow-lg active:scale-[0.98] disabled:opacity-50 disabled:shadow-none disabled:active:scale-100';

export const btnSecondary =
	'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800';

export const btnGhostIcon =
	'inline-flex h-10 w-10 items-center justify-center rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200';

export const segmented = 'inline-flex rounded-xl bg-gray-100 p-0.5 text-xs font-semibold dark:bg-gray-800';

export function segment(active: boolean): string {
	return `rounded-lg px-3 py-1.5 transition ${
		active
			? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-gray-100'
			: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
	}`;
}

export const menu =
	'absolute right-0 top-full z-40 mt-1 w-60 overflow-hidden rounded-2xl border border-gray-200 bg-white py-1 shadow-xl dark:border-gray-700 dark:bg-gray-900';

export function menuItem(danger = false): string {
	return `flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm transition hover:bg-gray-100 dark:hover:bg-gray-800 ${
		danger ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-200'
	}`;
}

export const METER_TYPE_GRADIENT: Record<MeterType, string> = {
	electricity: 'from-amber-500 to-orange-600 shadow-amber-500/25',
	water: 'from-sky-500 to-blue-600 shadow-sky-500/25',
	gas: 'from-orange-500 to-red-500 shadow-orange-500/25',
	heat: 'from-rose-500 to-red-600 shadow-rose-500/25',
	other: 'from-violet-500 to-purple-600 shadow-violet-500/25',
};

export const METER_TYPE_TINT: Record<MeterType, string> = {
	electricity: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
	water: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
	gas: 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300',
	heat: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
	other: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
};
