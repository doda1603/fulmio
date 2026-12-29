import { sizeLabel } from './files';
import type { CrewChannel, Kept } from './types';

/** How long a channel keeps pictures and files. The same choice as on the server (models/crew_files.go). */
export const KEEP_CHOICES: readonly { days: number; label: string; after: string }[] = [
	{ days: 0, label: 'Für immer', after: '' },
	{ days: 365, label: '1 Jahr', after: 'einem Jahr' },
	{ days: 90, label: '90 Tage', after: '90 Tagen' },
	{ days: 30, label: '30 Tage', after: '30 Tagen' }
];

/** What is too old already stays for so many days when somebody chooses a shorter time */
export const KEEP_GRACE_DAYS = 7;

const DAY_MS = 86_400_000;

const dayOf = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long' });
const dayWithYear = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });

const dateLabel = (date: Date, now: Date) => (date.getFullYear() === now.getFullYear() || date.getTime() - now.getTime() < 60 * DAY_MS ? dayOf : dayWithYear).format(date);

/** Whoever runs the channel decides, between two people both. */
export const mayKeep = (channel: Pick<CrewChannel, 'kind' | 'manages'>) => channel.kind === 'direct' || channel.manages;

export function keepSentence(days: number): string {
	const choice = KEEP_CHOICES.find((c) => c.days === days);
	return days === 0 ? 'Bilder und Dateien bleiben, bis sie jemand löscht.' : `Bilder und Dateien werden nach ${choice?.after ?? `${days} Tagen`} gelöscht.`;
}

/** The line in the channel after somebody has changed it, without the name in front. Null for other lines. */
export function keepLine(body: string): string | null {
	const days = /^keep:(\d+)$/.exec(body)?.[1];
	return days === undefined ? null : `hat eingestellt: ${keepSentence(Number(days)).slice(0, -1)}`;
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
	return days <= 1 ? 'wird bald gelöscht' : `noch ${days} Tage`;
}

export const goesOn = (until: Date | null, now = new Date()) => until && `Wird am ${dateLabel(until, now)} gelöscht.`;

/** What a shorter time means for things that are there already. Null if nothing goes. */
export function shorterNote(kept: Kept, days: number, now = new Date()): string | null {
	const older = kept.older[days];
	if (!days || !older?.count) return null;
	const date = dateLabel(new Date(now.getTime() + KEEP_GRACE_DAYS * DAY_MS), now);
	const what = older.count === 1 ? '1 Bild oder Datei' : `${older.count.toLocaleString('de-DE')} Bilder und Dateien`;
	const goes = older.count === 1 ? 'ist schon älter und verschwindet' : 'sind schon älter und verschwinden';
	return `${what} (${sizeLabel(older.size)}) ${goes} am ${date}. Bis dahin kann jeder noch sichern, was er braucht.`;
}
