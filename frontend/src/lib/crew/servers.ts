import { plural, t } from '@lingui/core/macro';
import { listOf } from '../i18n/format';
import type { CrewChannel, CrewServer, ServerRole, VoicePerson } from './types';

/** Place in the bar at the left that is no server: direct messages and invitations. */
export const HOME = 'home';

export const ROLE_NAMES: Readonly<Record<ServerRole, string>> = { owner: t`Besitzer`, mod: t`Moderator`, member: t`Mitglied` };

/** May invite people, make channels and run those they are in. */
export const leads = (role: ServerRole | '') => role === 'owner' || role === 'mod';

/** The server decides, this only keeps buttons away that would not work (backend CrewMayRemove). */
export function mayRemove(actor: ServerRole, target: ServerRole | ''): boolean {
	if (target === 'owner') return false;
	return target === 'mod' ? actor === 'owner' : leads(actor);
}

export const placeOf = (channel: Pick<CrewChannel, 'kind' | 'server_id'>) => (channel.kind === 'direct' ? HOME : channel.server_id);

export interface Badge {
	/** Something is unread that is not muted */
	unread: boolean;
	/** Meant for this account: mentions, and everything between two people */
	hot: number;
}

export function badgeOf(channels: readonly CrewChannel[], place: string): Badge {
	const badge: Badge = { unread: false, hot: 0 };
	for (const channel of channels) {
		if (placeOf(channel) !== place || channel.notify === 'none' || channel.closed) continue;
		if (channel.unread > 0) badge.unread = true;
		badge.hot += channel.kind === 'direct' ? channel.unread : channel.mentions;
	}
	return badge;
}

/** Nothing of it rings: all of its channels are muted */
export function isQuiet(channels: readonly CrewChannel[], server: string): boolean {
	const here = channels.filter((c) => c.server_id === server);
	return here.length > 0 && here.every((c) => c.notify === 'none');
}

/** Who talks in one of its voice channels right now, everybody once */
export function talkersIn(channels: readonly CrewChannel[], voices: Readonly<Record<string, readonly VoicePerson[]>>, server: string): string[] {
	return [...new Set(channels.filter((c) => c.server_id === server && c.kind === 'voice').flatMap((c) => (voices[c.id] ?? []).map((p) => p.username)))];
}

function talkNote(talkers: readonly string[]): string {
	if (talkers.length === 0) return '';
	if (talkers.length > 2) return t`${talkers.length} reden gerade`;
	const who = listOf(talkers);
	return talkers.length === 1 ? t`${who} redet gerade` : t`${who} reden gerade`;
}

function newsNote(mentions: number, fresh: readonly string[]): string {
	if (mentions > 0) return plural(mentions, { one: '# Erwähnung', other: '# Erwähnungen' });
	if (fresh.length === 0) return '';
	return fresh.length === 1 ? t`Neues in ${fresh[0]}` : t`Neues in ${fresh.length} Kanälen`;
}

/** The line below the name of a server: who talks, and what is new. Empty if there is nothing to say. */
export function serverNote(channels: readonly CrewChannel[], server: string, talkers: readonly string[]): string {
	if (isQuiet(channels, server)) return t`Stumm`;
	const fresh = channels.filter((c) => c.server_id === server && c.unread > 0 && c.notify !== 'none');
	const mentions = fresh.reduce((sum, c) => sum + c.mentions, 0);
	return [talkNote(talkers), newsNote(mentions, fresh.map((c) => c.name))].filter(Boolean).join(' · ');
}

/** What opens when somebody goes to a place: the channel they were in last, otherwise the first of its text channels. */
export function entrance(channels: readonly CrewChannel[], place: string, last: string | undefined): string | null {
	const here = channels.filter((c) => placeOf(c) === place && !c.closed);
	return (here.find((c) => c.id === last) ?? (place === HOME ? undefined : (here.find((c) => c.kind === 'text') ?? here[0])))?.id ?? null;
}

/** The channels of a server in the order they are listed */
export function listed(channels: readonly CrewChannel[], server: string): CrewChannel[] {
	const here = channels.filter((c) => c.server_id === server);
	return [...here.filter((c) => c.kind === 'text'), ...here.filter((c) => c.kind === 'voice')];
}

/** The channel above or below another one in the list, from the end back to the beginning. `fresh`: only where something is new. */
export function neighbour(list: readonly CrewChannel[], current: string | null, step: 1 | -1, fresh = false): string | null {
	const from = list.findIndex((c) => c.id === current);
	const start = from < 0 && step < 0 ? 0 : from;
	for (let i = 1; i <= list.length; i++) {
		const next = list[(((start + step * i) % list.length) + list.length) % list.length];
		if (next.id !== current && (!fresh || (next.unread > 0 && next.notify !== 'none'))) return next.id;
	}
	return null;
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- words in the names people give, whatever the language
const SMALL_WORDS = new Set(['von', 'vom', 'der', 'die', 'das', 'und', 'für', 'am', 'im', 'the', 'of', 'and']);

/** Two letters for the picture of a server: of the first two words that say something, otherwise of the only one. */
export function serverInitials(name: string): string {
	const all = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	const telling = all.filter((word) => !SMALL_WORDS.has(word.toLowerCase()));
	const words = telling.length > 0 ? telling : all;
	if (words.length === 0) return '?';
	if (words.length > 1) return ([...words[0]][0] + [...words[1]][0]).toUpperCase();
	const [first, second = ''] = [...words[0]];
	return first.toUpperCase() + second;
}

export const memberCount = (count: number) => plural(count, { one: '# Mitglied', other: '# Mitglieder' });

/** From so many people on, newcomers only hear of mentions at first (backend CrewLargeServer). */
export const LARGE_SERVER = 25;

/** What becomes of a server when this account leaves it. */
export function partingText({ role, member_count }: Pick<CrewServer, 'role' | 'member_count'>): string {
	if (member_count <= 1) return t`Du bist das letzte Mitglied. Der Server wird mit allen Kanälen, Nachrichten und Bildern gelöscht.`;
	const lost = t`Du verlierst alle seine Kanäle. Zurück kommst du nur mit einer neuen Einladung.`;
	return role === 'owner' ? `${t`Der Server geht an den Moderator über, der am längsten dabei ist, sonst an das älteste Mitglied.`} ${lost}` : lost;
}

// ---- The channel somebody was in last, per place. Signing out clears it (pwa/accountData.ts).

const LAST = 'crew_last_channels';

function lastOnes(): Record<string, string> {
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(LAST) ?? '{}');
		return kept && typeof kept === 'object' ? (kept as Record<string, string>) : {};
	} catch {
		return {};
	}
}

export const lastIn = (place: string): string | undefined => lastOnes()[place];

/** The server somebody was on last */
export const lastServer = (): string | undefined => Object.keys(lastOnes()).findLast((place) => place !== HOME);

export function rememberChannel(place: string, channel: string): void {
	try {
		const { [place]: _, ...others } = lastOnes();
		// The latest one last, see lastServer
		localStorage.setItem(LAST, JSON.stringify({ ...others, [place]: channel }));
	} catch {}
}
