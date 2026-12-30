import { callIn } from './calls';
import { isRecording } from './recording';
import type { CrewChanges, CrewChannel, CrewMessage, CrewPage, CrewReply } from './types';

/**
 * The loaded part of a channel. It lies in blocks, one per page: a new message only
 * replaces the block it is in, all others stay the same objects and are not drawn again.
 */
export interface LogBlock {
	/** Id of the first message when the block was made, never changes */
	key: number;
	messages: readonly CrewMessage[];
}

export interface ChannelLog {
	blocks: readonly LogBlock[];
	/** Number of the last change this log contains */
	rev: number;
	moreBefore: boolean;
	/** The newest messages are not loaded, after a jump into the past */
	moreAfter: boolean;
}

export const BLOCK_SIZE = 50;

export function firstMessage(log: ChannelLog): CrewMessage | undefined {
	return log.blocks[0]?.messages[0];
}

export function lastMessage(log: ChannelLog): CrewMessage | undefined {
	return log.blocks.at(-1)?.messages.at(-1);
}

export function findMessage(log: ChannelLog, id: number): CrewMessage | undefined {
	for (const block of log.blocks) {
		if ((block.messages.at(-1)?.id ?? 0) >= id) return block.messages.find((m) => m.id === id);
	}
	return undefined;
}

/** A message as a quote or a line of a list shows it */
export function replyOf(message: CrewMessage): CrewReply {
	const call = callIn(message);
	return { ...(call && { call }), id: message.id, client_id: message.client_id, author_id: message.author_id, author_name: message.author_name, body: call ? '' : message.body.replace(/\s+/g, ' ').slice(0, 160), has_images: message.images.length > 0, has_files: !!message.files?.length, has_voice: message.files?.some(isRecording), veiled: message.veiled, agent: message.author_kind === 'agent', sealed: message.sealed };
}

/** Where somebody stopped reading. `count` is what was unread behind it when the channel was opened. */
export interface Mark {
	after: number;
	count: number;
}

/** Where the message after `after` lies, seen from the loaded part: in it, or beyond one of its ends. */
export function placeOf(log: ChannelLog, after: number): 'above' | 'here' | 'below' {
	if (log.moreBefore && (firstMessage(log)?.id ?? Infinity) > after) return 'above';
	return log.moreAfter && (lastMessage(log)?.id ?? 0) <= after ? 'below' : 'here';
}

/**
 * How many unread messages begin above the loaded part. 0 if there are none, or if the line
 * "Neu" is loaded: then the list begins there by itself.
 */
export function missedIn(log: ChannelLog, channel: Pick<CrewChannel, 'last_read_id' | 'unread'>, mark: Mark | undefined): number {
	const count = (mark?.count ?? 0) + channel.unread;
	return count > 0 && placeOf(log, mark?.after ?? channel.last_read_id) === 'above' ? count : 0;
}

function blocksOf(messages: readonly CrewMessage[]): LogBlock[] {
	const blocks: LogBlock[] = [];
	for (let i = 0; i < messages.length; i += BLOCK_SIZE) {
		const part = messages.slice(i, i + BLOCK_SIZE);
		blocks.push({ key: part[0].id, messages: part });
	}
	return blocks;
}

/** The log starts over with a page: the newest messages, or those around a message. */
export function logFrom(page: CrewPage): ChannelLog {
	return { blocks: blocksOf(page.messages), rev: page.rev, moreBefore: page.more_before, moreAfter: page.more_after };
}

export function addOlder(log: ChannelLog, page: CrewPage): ChannelLog {
	const first = firstMessage(log)?.id ?? Infinity;
	const older = page.messages.filter((m) => m.id < first);
	return { ...log, blocks: [...blocksOf(older), ...log.blocks], moreBefore: page.more_before };
}

export function addNewer(log: ChannelLog, page: CrewPage): ChannelLog {
	const last = lastMessage(log)?.id ?? 0;
	const newer = page.messages.filter((m) => m.id > last);
	return { ...log, blocks: [...log.blocks, ...blocksOf(newer)], moreAfter: page.more_after };
}

function mapMessages(blocks: readonly LogBlock[], change: (message: CrewMessage) => CrewMessage | null): LogBlock[] {
	const out: LogBlock[] = [];
	for (const block of blocks) {
		let touched = false;
		const messages: CrewMessage[] = [];
		for (const message of block.messages) {
			const next = change(message);
			if (next !== message) touched = true;
			if (next) messages.push(next);
		}
		if (!touched) out.push(block);
		else if (messages.length > 0) out.push({ key: block.key, messages });
	}
	return out;
}

/** Brings one message in: new, edited, with other reactions, or deleted. */
function put(log: ChannelLog, message: CrewMessage): ChannelLog {
	if (message.deleted) {
		const blocks = mapMessages(log.blocks, (m) => {
			if (m.id === message.id) return null;
			return m.reply?.id === message.id ? { ...m, reply: undefined, reply_gone: true } : m;
		});
		return { ...log, blocks };
	}
	const known = findMessage(log, message.id);
	if (known) {
		if (known.rev > message.rev) return log;
		const edited = known.body !== message.body;
		const blocks = mapMessages(log.blocks, (m) => {
			if (m.id === message.id) return message;
			// Answers quote it, they show the new text
			return edited && m.reply?.id === message.id ? { ...m, reply: { ...m.reply, body: message.body.replace(/\s+/g, ' ').slice(0, 160), veiled: message.veiled, sealed: message.sealed, lock: message.lock } } : m;
		});
		return { ...log, blocks };
	}
	// Not loaded: too old, or there is a gap up to the newest ones
	const first = firstMessage(log);
	if (log.moreAfter || (first && message.id < first.id && log.moreBefore)) return log;
	// A missed message can arrive after a later one, it still belongs before it
	let at = log.blocks.length - 1;
	while (at > 0 && log.blocks[at].messages[0].id > message.id) at--;
	const block = log.blocks[at];
	const last = at === log.blocks.length - 1;
	if (!block || (last && block.messages.length >= BLOCK_SIZE && message.id > block.messages.at(-1)!.id)) {
		return { ...log, blocks: [...log.blocks, { key: message.id, messages: [message] }] };
	}
	const messages = [...block.messages, message].sort((a, b) => a.id - b.id);
	return { ...log, blocks: log.blocks.with(at, { key: block.key, messages }) };
}

/**
 * A change from the live connection. `gap` means that one before it is missing: the log
 * keeps its number, and whoever calls asks for everything since then.
 */
export function applyLive(log: ChannelLog, rev: number, message?: CrewMessage): { log: ChannelLog; gap: boolean } {
	const next = message ? put(log, message) : log;
	if (rev <= log.rev) return { log: next, gap: false };
	if (rev > log.rev + 1) return { log: next, gap: true };
	return { log: { ...next, rev }, gap: false };
}

/** Everything since the number of the log. Null if it is too much, then the newest page comes instead. */
export function applyChanges(log: ChannelLog, changes: CrewChanges): ChannelLog | null {
	if (changes.reset) return null;
	let next = log;
	for (const message of [...changes.messages].sort((a, b) => a.id - b.id)) next = put(next, message);
	return changes.rev > next.rev ? { ...next, rev: changes.rev } : next;
}

/** Pictures and voice messages that a change has taken away, with their message or alone. The copies on the device go too. */
export function lostPictures(before: ChannelLog, after: ChannelLog): string[] {
	const there = (blocks: readonly LogBlock[]) => blocks.flatMap((b) => b.messages.flatMap((m) => [...m.images, ...(m.files ?? []).filter(isRecording)].filter((i) => !i.gone).map((i) => i.id)));
	const kept = new Set(before.blocks);
	const now = new Set(there(after.blocks.filter((b) => !kept.has(b))));
	const same = new Set(after.blocks);
	return there(before.blocks.filter((b) => !same.has(b))).filter((id) => !now.has(id));
}

/** The last messages, for the copy on this device. */
export function tailOf(log: ChannelLog, count = BLOCK_SIZE): ChannelLog | null {
	if (log.moreAfter) return null;
	const messages = log.blocks.slice(-2).flatMap((block) => block.messages);
	const kept = messages.slice(-count);
	return { blocks: blocksOf(kept), rev: log.rev, moreBefore: log.moreBefore || kept.length < messages.length || log.blocks.length > 2, moreAfter: false };
}

export type LogRow =
	| { kind: 'day'; key: string; date: Date }
	| { kind: 'unread'; key: string }
	| { kind: 'system'; key: string; message: CrewMessage }
	/** `head` starts a new speaker: with picture, name and time */
	| { kind: 'message'; key: string; message: CrewMessage; head: boolean };

const SAME_SPEAKER_MS = 5 * 60_000;

function dayOf(iso: string): string {
	const date = new Date(iso);
	return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Messages in a row by the same person stand together, unless one answers something. */
export function continues(previous: CrewMessage | undefined, message: CrewMessage): boolean {
	return (
		!!previous &&
		previous.author_kind !== 'system' &&
		previous.author_id === message.author_id &&
		// The same agent under another persona is somebody else to the reader
		previous.author_name === message.author_name &&
		// How it was encrypted stands next to the name, so it has to hold for all below it
		previous.readable === message.readable &&
		previous.former === message.former &&
		!message.reply &&
		!message.reply_gone &&
		dayOf(previous.created_at) === dayOf(message.created_at) &&
		Date.parse(message.created_at) - Date.parse(previous.created_at) < SAME_SPEAKER_MS
	);
}

/** What a block shows. `unreadAfter` is the last message read before the channel was opened. */
export function rowsOf(messages: readonly CrewMessage[], previous: CrewMessage | undefined, unreadAfter: number | null, me: string): LogRow[] {
	const rows: LogRow[] = [];
	let before = previous;
	for (const message of messages) {
		if (!before || dayOf(before.created_at) !== dayOf(message.created_at)) {
			rows.push({ kind: 'day', key: `day-${dayOf(message.created_at)}-${message.id}`, date: new Date(message.created_at) });
		}
		const unread = unreadAfter !== null && message.id > unreadAfter && (before?.id ?? 0) <= unreadAfter && message.author_id !== me;
		if (unread) rows.push({ kind: 'unread', key: 'unread' });
		if (message.author_kind === 'system') rows.push({ kind: 'system', key: message.client_id, message });
		else rows.push({ kind: 'message', key: message.client_id, message, head: unread || !continues(before, message) });
		before = message;
	}
	return rows;
}
