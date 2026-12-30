import { createContext, use, useSyncExternalStore } from 'react';
import type { Crew } from '$lib/crew/away';
import { isRecording } from '$lib/crew/recording';
import type { CrewFilter } from '$lib/crew/filter';
import type { Subject } from '$lib/crew/reports';
import type { CrewChannel, CrewFile, CrewImage, CrewMessage, CrewReply, CrewServer, ServerMember, StoredFile } from '$lib/crew/types';
import type { MenuPoint } from './Menu';

export type Sheet =
	| { kind: 'create-server' }
	| { kind: 'server' | 'server-invite' | 'server-members' | 'server-notify' | 'leave-server' | 'delete-server'; server: CrewServer }
	| { kind: 'server-member' | 'hand-over' | 'kick'; server: CrewServer; member: ServerMember }
	/** A new channel */
	| { kind: 'create'; server: CrewServer }
	| { kind: 'add-people'; server: CrewServer; channel: CrewChannel }
	| { kind: 'details' | 'notify' | 'leave' | 'delete'; channel: CrewChannel }
	| { kind: 'add-agent'; channel: CrewChannel }
	| { kind: 'agent' | 'remove-agent'; channel: CrewChannel; agentId: string }
	| { kind: 'jobs' | 'memory' | 'skills' | 'files'; channel: CrewChannel }
	/** What this account has uploaded */
	| { kind: 'storage' }
	| { kind: 'push' }
	/** The own keys, and comparing them with those of the other person */
	| { kind: 'keys' }
	| { kind: 'safety-number'; channel: CrewChannel }
	| { kind: 'own-agents' }
	/** `name`: somebody who has to be asked first */
	| { kind: 'new-direct'; name?: string }
	| { kind: 'block'; user: { id: string; name: string } }
	| { kind: 'blocked' }
	| { kind: 'report'; subject: Subject }
	| { kind: 'my-reports' }
	| { kind: 'filter' }
	| { kind: 'server-filter'; server: CrewServer }
	/** How good the lines of the conversation are */
	| { kind: 'connection' }
	/** How good voice and pictures go out from here, and the most a server or a channel allows */
	| { kind: 'media' }
	| { kind: 'server-media'; server: CrewServer }
	| { kind: 'channel-media'; channel: CrewChannel }
	| { kind: 'search' }
	/** What can be done with something. In a menu at the mouse, on a phone in a sheet. */
	| { kind: 'message'; message: CrewMessage }
	| { kind: 'person'; person: { id: string; name: string } }
	| { kind: 'channel-menu'; channel: CrewChannel }
	| { kind: 'server-menu'; server: CrewServer }
	/** `operator`: the superadmin, who does not run the channel */
	| { kind: 'delete-message'; message: CrewMessage; operator?: boolean }
	/** Before the superadmin deletes the place a report comes from */
	| { kind: 'delete-place'; place: string; whole: 'channel' | 'server'; settle: () => Promise<void> }
	| { kind: 'remove-member'; channel: CrewChannel; user: { id: string; name: string } }
	/** `sent`: when, decides how long it stays. `reported`: the superadmin looks at it because of a report. */
	| { kind: 'image'; channelId: string; image: CrewImage; sent: string; reported?: boolean }
	| { kind: 'file'; channelId: string; file: CrewFile; sent: string; reported?: boolean }
	| StoredSheet
	| ConsentSheet;

/** An attachment from a list. Lies over the sheet with the list, which stays as it is. */
/** Comes above whatever is open, so nothing typed there gets lost */
export interface ConsentSheet {
	kind: 'ai-consent';
	/** Goes on with what somebody wanted to do */
	then?: () => void;
	/** The same without an agent */
	anyway?: () => void;
}

export interface StoredSheet {
	kind: 'stored';
	file: StoredFile;
	/** From the list of what takes up the room: there it is rarely about opening it */
	waits?: boolean;
	/** It was deleted */
	onGone: () => void;
}

export interface CrewActions extends Crew {
	me: { id: string; name: string };
	/** Names of the people this account has blocked, by their id */
	blocked: ReadonlyMap<string, string>;
	filter: CrewFilter;
	/** Agents may read what this account writes */
	agreed: boolean;
	/** Channels where the pictures of others lie covered */
	covered: ReadonlySet<string>;
	show: (channelId: string) => void;
	/** `at`: where a menu comes up, for the kinds that are one */
	open: (sheet: Sheet, at?: MenuPoint) => void;
	/** Leads to the page with the AI settings of a server */
	showAi: (serverId: string) => void;
	/** Closes what is open and shows a message, wherever it is */
	goTo: (channelId: string, messageId: number) => Promise<void>;
	/** Opens the conversation with one person, or the sheet to ask a stranger. Fails with a sentence for the page. */
	writeTo: (username: string) => Promise<void>;
	reply: (to: CrewReply) => void;
	edit: (message: CrewMessage) => void;
	/** Puts the name into the message somebody is writing */
	mention: (name: string) => void;
	/** Shows a problem for a moment */
	complain: (problem: string) => void;
}

export const CrewContext = createContext<CrewActions | null>(null);

export const useCrew = () => use(CrewContext)!;

/** The conversation, drawn anew whenever somebody begins to speak */
export function useCall() {
	const { call } = useCrew();
	return useSyncExternalStore(call.subscribe, call.getView);
}

export function useTalk() {
	const { talk } = useCrew();
	return useSyncExternalStore(talk.subscribe, talk.getView);
}

export function useTape() {
	const { tape } = useCrew();
	return useSyncExternalStore(tape.subscribe, tape.getView);
}

export function useKeyring() {
	const { keyring } = useCrew();
	return useSyncExternalStore(keyring.subscribe, keyring.getView);
}

export function replyTo(message: CrewMessage): CrewReply {
	return { id: message.id, client_id: message.client_id, author_id: message.author_id, author_name: message.author_name, body: message.body.replace(/\s+/g, ' ').slice(0, 160), has_images: message.images.length > 0, has_files: !!message.files?.length, has_voice: message.files?.some(isRecording), veiled: message.veiled, agent: message.author_kind === 'agent', sealed: message.sealed };
}
