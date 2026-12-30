import { t } from '@lingui/core/macro';
import { writable } from '../store';
import type { Call, CallPerson } from './call';
import type { Keyring } from './keyring';
import type { WishStore } from './media';
import type { Player } from './player';
import type { Sealer } from './sealer';
import type { CrewSession } from './session';
import type { Talk } from './talk';
import type { Tape } from './tape';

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
	/** Records voice messages */
	tape: Tape;
	/** Plays them */
	player: Player;
	/** Keys for conversations between two people */
	keyring: Keyring;
	/** Encrypts and decrypts with them */
	sealer: Sealer;
}

/** A conversation that goes on while another module is on screen, or why it ended there. */
export type Away = { crew: Crew } | { problem: string };

export const away = writable<Away | null>(null);

export function whoSpeaks(people: readonly CallPerson[]): string {
	const names = people.filter((p) => p.speaking).map((p) => (p.me ? t`Du` : p.username));
	if (names.length === 0) return people.length === 1 ? t`Nur du bist hier` : t`${people.length} im Gespräch`;
	if (names.length > 1) return t`${names.join(', ')} sprechen`;
	return people.some((p) => p.me && p.speaking) ? t`Du sprichst` : t`${names[0]} spricht`;
}
