import { writable } from '../store';
import type { Call, CallPerson } from './call';
import type { WishStore } from './media';
import type { CrewSession } from './session';
import type { Talk } from './talk';

// Every page loads this file for the bar at the top. So only types from the rest of Crew.

/** Everything Crew keeps in memory while it runs */
export interface Crew {
	session: CrewSession;
	/** The conversation this device is in */
	call: Call;
	/** Talking to agents in it */
	talk: Talk;
	/** How good voice and pictures of this device should be */
	wish: WishStore;
}

/** A conversation that goes on while another module is on screen, or why it ended there. */
export type Away = { crew: Crew } | { problem: string };

export const away = writable<Away | null>(null);

export function whoSpeaks(people: readonly CallPerson[]): string {
	const names = people.filter((p) => p.speaking).map((p) => (p.me ? 'Du' : p.username));
	if (names.length === 0) return people.length === 1 ? 'Nur du bist hier' : `${people.length} im Gespräch`;
	if (names.length > 1) return `${names.join(', ')} sprechen`;
	return names[0] === 'Du' ? 'Du sprichst' : `${names[0]} spricht`;
}
