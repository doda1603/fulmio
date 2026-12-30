import { callIn } from './calls';
import { replyOf, type ChannelLog } from './log';
import type { CrewChannel, CrewLine, CrewMessage, CrewReply } from './types';

/**
 * What was said last between two people, for the list of conversations. Of those that are loaded it
 * comes from their messages, of all others from the server: at the beginning, and when something was missed.
 */
export type Lines = Readonly<Record<string, CrewReply>>;

/** What of it lies on the device */
export interface KeptLines {
	lines: Lines;
	/** The state of each conversation its line was taken from */
	revs: [string, number][];
}

export interface LinesDeps {
	ask: () => Promise<CrewLine[]>;
	/** Decrypts one, if there is something to decrypt */
	open: (channel: string, line: CrewReply) => Promise<CrewReply>;
	show: (lines: Lines) => void;
}

/** So many are opened at once. The first of them are on screen, the others follow. */
const AT_ONCE = 10;

/** With a warning in the conversation nothing of it stands in the list, where the warning would be missing. */
const lineOf = (message: CrewMessage): CrewReply => ({ ...replyOf(message), lock: message.lock ?? (message.exposed || message.late || message.unsure || message.written ? 'broken' : undefined) });

/** Calls count as well, other lines of the system do not */
const isSaid = (message: CrewMessage) => (message.author_kind !== 'system' || !!callIn(message)) && !message.deleted;

function lastSaid(log: ChannelLog): CrewMessage | undefined {
	for (const block of log.blocks.toReversed()) {
		const last = block.messages.findLast(isSaid);
		if (last) return last;
	}
	return undefined;
}

export function createLines({ ask, open, show }: LinesDeps) {
	let lines: Lines = {};
	const revs = new Map<string, number>();
	/** The messages lines were made from, so that the same one does not have everything drawn again */
	const made = new Map<string, CrewMessage>();
	let asking = false;
	let again = false;

	function change(part: Record<string, CrewReply | undefined>) {
		const next = { ...lines };
		for (const [id, line] of Object.entries(part)) {
			if (line) next[id] = line;
			else delete next[id];
		}
		lines = next;
		show(lines);
	}

	async function load(channels: readonly CrewChannel[]): Promise<void> {
		// The answer on its way may be older than what is asked for now
		if (asking) {
			again = true;
			return;
		}
		asking = true;
		try {
			const known = channels.filter((c) => c.kind === 'direct');
			const found = await ask();
			for (let i = 0; i < found.length; i += AT_ONCE) {
				const part = await Promise.all(found.slice(i, i + AT_ONCE).map(async ({ channel_id: id, rev, last }) => ({ id, rev, last: await open(id, last) })));
				// Something newer has come in meanwhile
				const fresh = part.filter(({ id, rev }) => rev >= (revs.get(id) ?? 0));
				for (const { id, rev } of fresh) {
					revs.set(id, rev);
					made.delete(id);
				}
				change(Object.fromEntries(fresh.map(({ id, last }) => [id, last])));
			}
			// Nothing to say about these, so nobody has to ask again before something happens there
			const silent = known.filter((c) => !found.some((line) => line.channel_id === c.id) && c.rev >= (revs.get(c.id) ?? 0));
			for (const { id, rev } of silent) revs.set(id, rev);
			if (silent.some((c) => lines[c.id])) change(Object.fromEntries(silent.map((c) => [c.id, undefined])));
		} catch {
			// The list shows what it knows, the next state asks again
		} finally {
			asking = false;
		}
		if (!again) return;
		again = false;
		await load(channels);
	}

	return {
		load,

		restore(kept: KeptLines) {
			for (const [id, rev] of kept.revs) if (!revs.has(id)) revs.set(id, rev);
			lines = { ...kept.lines, ...lines };
			show(lines);
		},

		kept: (): KeptLines => ({ lines, revs: [...revs] }),

		/** Whether something has happened in one of these conversations that no line says anything about. */
		misses: (channels: readonly CrewChannel[]) => channels.some((c) => c.kind === 'direct' && !c.closed && !!c.last_message_at && (revs.get(c.id) ?? -1) < c.rev),

		/** The messages of a conversation are here, or have changed. */
		from(id: string, log: ChannelLog) {
			// Not the end of it, or the copy on this device, which may be older than the line
			if (log.moreAfter || log.rev < (revs.get(id) ?? 0)) return;
			const last = lastSaid(log);
			if (!last && log.moreBefore) return;
			revs.set(id, log.rev);
			if (last && last === made.get(id)) return;
			if (last) made.set(id, last);
			else made.delete(id);
			if (last || lines[id]) change({ [id]: last && lineOf(last) });
		},

		/** Something has happened in a conversation that is not loaded. False if that is not enough to know its line. */
		heard(id: string, rev: number, message: CrewMessage | undefined): boolean {
			const known = revs.get(id);
			if (known !== undefined && rev <= known) return true;
			const last = lines[id]?.id ?? 0;
			if (!message || (message.deleted && message.id === last) || (known !== undefined && rev > known + 1)) return false;
			if (known !== undefined) revs.set(id, rev);
			if (isSaid(message) && message.id >= last) change({ [id]: lineOf(message) });
			return true;
		},

		forget(id: string) {
			revs.delete(id);
			made.delete(id);
			if (lines[id]) change({ [id]: undefined });
		}
	};
}
