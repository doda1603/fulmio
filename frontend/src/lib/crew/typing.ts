import { plural, t } from '@lingui/core/macro';

/** Who is writing right now. It lives only as long as somebody writes and is stored nowhere. */
export interface Typist {
	id: string;
	name: string;
}

/** While somebody goes on writing the others hear of it this often */
const AGAIN_MS = 3000;
/** Not more often than that, however quickly somebody empties the field and begins anew. The server has a limit too (crew_typing.go). */
const PAUSE_MS = 1000;
/** Without another word somebody has stopped, or their connection is gone */
const GONE_MS = 7000;

/** Tells the others that this account is writing. `say` gives back false without a connection. */
export function createTyper(say: (frame: object) => boolean, now: () => number = () => Date.now()) {
	let channel = '';
	let on = false;
	let said = -Infinity;

	function stop() {
		if (on) say({ t: 'typing', channel, on: false });
		on = false;
	}

	return {
		/** With every change of the text */
		wrote(id: string, text: string) {
			if (id !== channel) stop();
			channel = id;
			if (text.trim() === '') return stop();
			if (now() - said < (on ? AGAIN_MS : PAUSE_MS)) return;
			said = now();
			on = say({ t: 'typing', channel, on: true });
		},
		/** The message itself tells the others, saying it before would make the line go a moment too early. */
		sent() {
			on = false;
		},
		stop
	};
}

/** Keeps who writes where, and forgets it by itself. `onChange` only comes when somebody begins or stops. */
export function createTypists(onChange: (all: Readonly<Record<string, readonly Typist[]>>) => void) {
	let all: Readonly<Record<string, readonly Typist[]>> = {};
	const timers = new Map<string, ReturnType<typeof setTimeout>>();
	const key = (channel: string, id: string) => `${channel}|${id}`;

	function set(channel: string, people: readonly Typist[]) {
		const { [channel]: _, ...others } = all;
		all = people.length > 0 ? { ...others, [channel]: people } : others;
		onChange(all);
	}

	function done(channel: string, id: string) {
		clearTimeout(timers.get(key(channel, id)));
		timers.delete(key(channel, id));
		const people = all[channel] ?? [];
		if (people.some((p) => p.id === id)) set(channel, people.filter((p) => p.id !== id));
	}

	return {
		writes(channel: string, typist: Typist) {
			clearTimeout(timers.get(key(channel, typist.id)));
			timers.set(key(channel, typist.id), setTimeout(() => done(channel, typist.id), GONE_MS));
			const people = all[channel] ?? [];
			if (!people.some((p) => p.id === typist.id)) set(channel, [...people, typist]);
		},
		/** Somebody has stopped, or their message is there */
		done,
		/** Nobody any more: the connection was gone, or this account does not want to see it */
		clear() {
			for (const timer of timers.values()) clearTimeout(timer);
			timers.clear();
			if (Object.keys(all).length === 0) return;
			all = {};
			onChange(all);
		}
	};
}

/** From three people on their names would only push each other aside. */
export function typingLine(people: readonly Typist[]): string {
	const [first, second] = people.map((p) => p.name);
	if (people.length === 0) return '';
	if (people.length === 1) return t`${first} tippt…`;
	if (people.length === 2) return t`${first} und ${second} tippen…`;
	return plural(people.length, { one: '# Person tippt…', other: '# Leute tippen…' });
}
