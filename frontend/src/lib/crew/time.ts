import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';

const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' });
const dayWithYear = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' });
const short = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
/** Rounded: a day with a change of the clocks has 23 or 25 hours */
const daysAgo = (date: Date, now: Date) => Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);

export const clockOf = (iso: string) => clock.format(new Date(iso));

export function dayLabel(date: Date, now = new Date()): string {
	const ago = daysAgo(date, now);
	if (ago === 0) return t`Heute`;
	if (ago === 1) return t`Gestern`;
	return ago < 300 && ago > 0 ? day.format(date) : dayWithYear.format(date);
}

/** Time for a head of a message: today only the clock */
export function momentLabel(iso: string, now = new Date()): string {
	const date = new Date(iso);
	const ago = daysAgo(date, now);
	if (ago === 0) return clock.format(date);
	return `${ago === 1 ? t`Gestern` : short.format(date)}, ${clock.format(date)}`;
}

/** As short as possible, for a list: today the clock, before that the day */
export function shortMoment(iso: string, now = new Date()): string {
	const date = new Date(iso);
	const ago = daysAgo(date, now);
	if (ago === 0) return clock.format(date);
	return ago === 1 ? t`Gestern` : short.format(date);
}

/** With the day in any case, also for today */
export const dateAndClock = (ms: number): string => new Date(ms).toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
