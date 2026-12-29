// Shared class strings of the admin area: a calm cockpit, dense but readable.

export const card =
	'rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-[#1a2230] dark:bg-[#0c1118]';

export const cardTitle = 'm-0 text-sm font-semibold text-gray-900 dark:text-gray-100';

export const muted = 'text-xs text-gray-600 dark:text-gray-400';

/** 16px text so iOS doesn't zoom into the field. */
export const input =
	'w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base text-gray-900 placeholder:text-gray-400 transition focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:placeholder:text-gray-500';

export const label = 'mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400';

export const btnPrimary =
	'inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100';

export const btnSecondary =
	'inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:bg-transparent dark:text-gray-200 dark:hover:bg-gray-800';

export const btnDanger =
	'inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-500/10';

export const btnSolidDanger =
	'inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100';

export const btnGhostIcon =
	'inline-flex h-10 w-10 items-center justify-center rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200';

export type Tone = 'good' | 'warning' | 'critical' | 'info' | 'neutral';

export const TONE: Record<Tone, string> = {
	good: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200',
	warning: 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200',
	critical: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-200',
	info: 'bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-200',
	neutral: 'bg-gray-100 text-gray-700 dark:bg-gray-700/50 dark:text-gray-300'
};
