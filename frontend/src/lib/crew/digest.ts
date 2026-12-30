import { plural, t } from '@lingui/core/macro';
import { listOf } from '../i18n/format';
import { callSummary } from './calls';
import { VEILED } from './filter';
import { parseLine, type Span } from './format';
import { nameOf } from './hue';
import type { ChannelKind, CrewInvitation, CrewPerson, CrewReply, CrewRequest } from './types';

/** Crew at a glance, for the card on the dashboard (backend models/crew.go). Muted channels do not count. */
export interface CrewDigest {
	unread: number;
	mentions: number;
	/** In how many channels something is unread */
	busy: number;
	/** How many channels and conversations the account has */
	member: number;
	/** The few that matter most right now */
	chats: DigestChat[];
	talks: DigestTalk[];
	/** Servers that wait for an answer */
	invitations: CrewInvitation[];
	requests: CrewRequest[];
	/** This account wants hidden what the filter finds. In encrypted lines the device has to look itself. */
	filter?: boolean;
}

/** What waits for a yes or no, as one line. Null if nothing does. */
export function waitingLine({ invitations, requests }: Pick<CrewDigest, 'invitations' | 'requests'>): string | null {
	const count = invitations.length + requests.length;
	if (count > 1) return plural(count, { one: '# Anfrage wartet auf dich', other: '# Anfragen warten auf dich' });
	if (requests.length > 0) return t`${nameOf(requests[0].from_name)} möchte dir schreiben`;
	return invitations.length > 0 ? t`${nameOf(invitations[0].by_name)} lädt dich auf „${invitations[0].name}“ ein` : null;
}

export interface DigestChat {
	id: string;
	kind: ChannelKind;
	/** Of a direct one the other person, empty if the account is gone */
	name: string;
	server_name?: string;
	is_public: boolean;
	peer_id?: string;
	unread: number;
	mentions: number;
	muted?: boolean;
	last_message_at: string | null;
	last: CrewReply | null;
}

export interface DigestTalk {
	id: string;
	kind: ChannelKind;
	name: string;
	people: CrewPerson[];
}

const textOf = (spans: readonly Span[]): string => spans.map((span) => ('spans' in span ? textOf(span.spans) : span.text)).join('');

/** A message in one line without its markup. The server has cut it, so a mark may have lost its other half. */
export function plainLine(body: string): string {
	return textOf(parseLine(body.replace(/^(?:#{1,6}|[-*>])\s+/, '')))
		.replace(/\*\*|~~|`/g, '')
		.trim();
}

/** Last message of a chat with who wrote it, unless the title of the chat says that already. */
export function lastLine({ kind, name, last }: Pick<DigestChat, 'kind' | 'name' | 'last'>, me: string): string {
	if (!last) return t`Noch keine Nachricht für dich`;
	if (last.call) return callSummary(last.call, last.author_name === me, kind === 'direct');
	const text = last.lock ? t`Verschlüsselte Nachricht` : plainLine(last.body) || (last.has_images ? t`Bild` : last.has_voice ? t`Sprachnachricht` : last.has_files ? t`Datei` : t`Nachricht`);
	if (last.author_name === me) return t`Du: ${text}`;
	// The server says so only to those who want it hidden
	const shown = last.veiled ? VEILED : text;
	return kind === 'direct' && last.author_name === name ? shown : `${nameOf(last.author_name)}: ${shown}`;
}

function listed(names: readonly string[]): string {
	const more = names.length - 2;
	return listOf(more > 1 ? [names[0], names[1], plural(more, { one: '# weitere', other: '# weitere' })] : names);
}

/** Who talks where, seen from the account. */
export function talkLine({ kind, name, people }: DigestTalk, myId: string): string {
	const inside = people.some((p) => p.user_id === myId);
	const others = people.filter((p) => p.user_id !== myId).map((p) => p.username);
	if (kind === 'direct') {
		if (!inside) return t`${nameOf(name)} ruft an`;
		return others.length > 0 ? t`Im Gespräch mit ${nameOf(name)}` : t`Du rufst ${nameOf(name)} an`;
	}
	if (others.length === 0) return t`Nur du bist in „${name}“`;
	const who = listed(inside ? [...others, t`du`] : others);
	return plural(others.length + (inside ? 1 : 0), { one: `${who} ist in „${name}“`, other: `${who} reden in „${name}“` });
}

/** A call for this account comes first, then a conversation it is in, then the others. */
export function sortTalks(talks: readonly DigestTalk[], myId: string): DigestTalk[] {
	const rank = ({ kind, people }: DigestTalk) => {
		const inside = people.some((p) => p.user_id === myId);
		if (kind === 'direct' && !inside) return 0;
		return inside ? 1 : 2;
	};
	return [...talks].sort((a, b) => rank(a) - rank(b) || b.people.length - a.people.length);
}
