import { t } from '@lingui/core/macro';
import { listOf } from '../i18n/format';
import { nameOf } from './hue';
import { clockOf } from './time';
import type { CallLine, CrewMessage } from './types';

/** Longer than any answer of the server takes. Beyond that it is not the same conversation any more. */
const SAME_CALL_MS = 60_000;

/**
 * When a conversation began, by the clock of this device. The server only says how old it is, and
 * that was true a moment ago: of several answers the one that puts it earliest is the closest.
 */
export function beganAt(known: number | undefined, ageMs: number, now: number): number {
	const at = now - ageMs;
	return known !== undefined && at > known && at - known < SAME_CALL_MS ? known : at;
}

/** For a clock that runs: "0:07", "12:34", "1:02:03" */
export function runningTime(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
	const two = (n: number) => String(n).padStart(2, '0');
	return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}

/** How long something took, once it is over */
export function lasted(seconds: number): string {
	if (seconds < 60) return t`${Math.max(1, seconds)} Sek.`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return t`${minutes} Min.`;
	const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
	return rest > 0 ? t`${hours} Std. ${rest} Min.` : t`${hours} Std.`;
}

export interface CallWords {
	title: string;
	/** Next to the title: how long, or that nobody has answered */
	note: string;
	/** Somebody has waited for this account in vain */
	missed: boolean;
}

/** Only the system writes about calls, whatever else a message says of itself. */
export const callIn = (message: Pick<CrewMessage, 'author_kind' | 'call'>): CallLine | undefined => (message.author_kind === 'system' ? message.call : undefined);

/** A missed call is news like a message, all other lines of the system are not. */
export const isMissedCall = (message: Pick<CrewMessage, 'author_kind' | 'body'>) => message.author_kind === 'system' && message.body === 'call:missed';

/** What became of a call. `mine`: this account has begun it. */
export function callWords({ answered, seconds }: CallLine, mine: boolean, pair: boolean): CallWords {
	const time = lasted(seconds);
	if (pair) {
		if (answered) return { title: t`Anruf`, note: time, missed: false };
		return mine ? { title: t`Anruf`, note: t`Nicht angenommen`, missed: false } : { title: t`Verpasster Anruf`, note: '', missed: true };
	}
	if (answered || mine) return { title: t`Gespräch`, note: time, missed: false };
	return { title: t`Verpasstes Gespräch`, note: time, missed: true };
}

/** The same in one piece, for a list */
export function callSummary(call: CallLine, mine: boolean, pair: boolean): string {
	const { title, note } = callWords(call, mine, pair);
	return note ? `${title} · ${note}` : title;
}

/** Who was in a conversation of a channel, and from when to when */
export function callDetails({ answered, people, count, started_at, ended_at }: CallLine, me: string): string {
	const [from, to] = [clockOf(started_at), clockOf(ended_at)];
	const others = people.filter((p) => p.user_id !== me).map((p) => nameOf(p.username));
	const inside = others.length < people.length;
	const more = count - people.length;
	const who =
		people.length === 0 ? ''
		: answered ? listOf([...others, ...(inside ? [t`du`] : []), ...(more > 0 ? [t`${more} weitere`] : [])])
		: inside ? t`Du warst allein hier`
		: t`${others[0]} war allein hier`;
	return [from === to ? from : `${from}–${to}`, who].filter(Boolean).join(' · ');
}
