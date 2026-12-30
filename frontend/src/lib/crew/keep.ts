import { plural, t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { sizeLabel } from './files';
import type { CrewChannel, Kept } from './types';

/** How long a channel keeps pictures and files. The same choice as on the server (models/crew_files.go). */
export const KEEP_CHOICES: readonly { days: number; label: string }[] = [
	{ days: 0, label: t`Für immer` },
	{ days: 365, label: t`1 Jahr` },
	{ days: 90, label: t`90 Tage` },
	{ days: 30, label: t`30 Tage` }
];

/** What is too old already stays for so many days when somebody chooses a shorter time */
export const KEEP_GRACE_DAYS = 7;

const DAY_MS = 86_400_000;

const dayOf = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' });
const dayWithYear = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' });

const dateLabel = (date: Date, now: Date) => (date.getFullYear() === now.getFullYear() || date.getTime() - now.getTime() < 60 * DAY_MS ? dayOf : dayWithYear).format(date);

/** Whoever runs the channel decides, between two people both. */
export const mayKeep = (channel: Pick<CrewChannel, 'kind' | 'manages'>) => channel.kind === 'direct' || channel.manages;

export function keepSentence(days: number): string {
	if (days === 0) return t`Bilder, Dateien und Sprachnachrichten bleiben, bis sie jemand löscht.`;
	return days === 365 ? t`Bilder, Dateien und Sprachnachrichten werden nach einem Jahr gelöscht.` : t`Bilder, Dateien und Sprachnachrichten werden nach ${days} Tagen gelöscht.`;
}

/** The line in the channel after somebody has changed it, without the name in front. Null for other lines. */
export function keepLine(body: string): string | null {
	const days = /^keep:(\d+)$/.exec(body)?.[1];
	return days === undefined ? null : t`hat eingestellt: ${keepSentence(Number(days)).slice(0, -1)}`;
}

/** Day an attachment goes, null if it stays. */
export function expiresAt(channel: Pick<CrewChannel, 'keep_days' | 'keep_from'> | undefined, createdAt: string): Date | null {
	if (!channel?.keep_days) return null;
	return new Date(Math.max(Date.parse(createdAt) + channel.keep_days * DAY_MS, channel.keep_from ? Date.parse(channel.keep_from) : 0));
}

/** "noch 12 Tage", for a list */
export function daysLeft(until: Date | null, now = new Date()): string | null {
	if (!until) return null;
	const days = Math.ceil((until.getTime() - now.getTime()) / DAY_MS);
	return days <= 1 ? t`wird bald gelöscht` : plural(days, { one: 'noch # Tag', other: 'noch # Tage' });
}

export const goesOn = (until: Date | null, now = new Date()) => until && t`Wird am ${dateLabel(until, now)} gelöscht.`;

/** What a shorter time means for things that are there already. Null if nothing goes. */
export function shorterNote(kept: Kept, days: number, now = new Date()): string | null {
	const older = kept.older[days];
	if (!days || !older?.count) return null;
	const date = dateLabel(new Date(now.getTime() + KEEP_GRACE_DAYS * DAY_MS), now);
	const size = sizeLabel(older.size);
	return plural(older.count, {
		one: `# Bild oder Datei (${size}) ist schon älter und verschwindet am ${date}. Bis dahin kann jeder noch sichern, was er braucht.`,
		other: `# Bilder und Dateien (${size}) sind schon älter und verschwinden am ${date}. Bis dahin kann jeder noch sichern, was er braucht.`
	});
}
