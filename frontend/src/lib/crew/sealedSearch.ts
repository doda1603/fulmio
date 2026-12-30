import type { CrewChannel, CrewHit, SealedLine } from './types';

/**
 * Looks through encrypted conversations on this device, the server cannot. It loads them piece by
 * piece, the newest first, and stops as soon as there is enough to show. Nothing of it is kept.
 */

export const MOST_HITS = 40;
const SNIPPET = 200;

interface Line extends CrewHit {
	folded: string;
	/** Of its files */
	names: string[];
}

interface Deps {
	load: (channel: string, before?: number) => Promise<{ lines: SealedLine[]; more: boolean }>;
	/** Null for what this device cannot read */
	read: (room: CrewChannel, line: SealedLine) => Promise<{ text: string; names: string[]; author: string } | null>;
	filter: () => Promise<(text: string) => string>;
}

export interface SealedSearchView {
	hits: readonly CrewHit[];
	/** There is more to look through */
	busy: boolean;
	/** Not all of it could be looked through */
	failed: boolean;
}

/** As the database compares: neither case nor accents matter */
const fold = (text: string) => text.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase().replace(/ß/g, 'ss');

/** Cuts a long message so that what was found stays in it, as crewSnippet does on the server. */
function snippet(body: string, text: string): string {
	const line = body.replace(/\s+/g, ' ').trim();
	if (line.length <= SNIPPET) return line;
	const at = line.toLowerCase().indexOf(text.toLowerCase());
	const start = Math.max(0, at - SNIPPET / 4);
	const end = Math.min(start + SNIPPET, line.length);
	return `${start > 0 ? '…' : ''}${line.slice(start, end)}${end < line.length ? '…' : ''}`;
}

export function createSealedSearch({ load, read, filter }: Deps, channels: readonly CrewChannel[]) {
	const rooms = channels.filter((c) => c.kind === 'direct' && c.sealed).map((room) => ({ room, before: undefined as number | undefined, more: true }));
	let lines: Line[] = [];
	let wanted = '';
	let running = false;
	let stopped = false;
	let failed = false;
	let view: SealedSearchView = { hits: [], busy: false, failed: false };
	const listeners = new Set<() => void>();

	/** Everything newer than this has been looked at in all of them. What is older may still be pushed back. */
	const next = () => rooms.filter((r) => r.more).sort((a, b) => (b.before ?? Infinity) - (a.before ?? Infinity))[0];

	function found(): CrewHit[] {
		const text = fold(wanted);
		if (text.length < 2) return [];
		const hits: Line[] = [];
		for (const line of lines) {
			const file = line.names.find((name) => fold(name).includes(text));
			if (file || line.folded.includes(text)) hits.push({ ...line, file });
			if (hits.length === MOST_HITS) break;
		}
		return hits.map(({ folded: _, names: __, ...hit }) => ({ ...hit, body: snippet(hit.body, wanted) }));
	}

	function show() {
		const hits = found();
		view = { hits, busy: running && wanted !== '', failed };
		for (const listener of listeners) listener();
		return hits.length;
	}

	async function run() {
		if (running) return;
		running = true;
		failed = false;
		try {
			const offence = await filter();
			while (!stopped && wanted && show() < MOST_HITS) {
				const from = next();
				if (!from) break;
				const batch = await load(from.room.id, from.before);
				const opened = await Promise.all(batch.lines.map((line) => read(from.room, line)));
				const fresh = batch.lines.flatMap((line, i): Line[] => {
					const { text = '', names = [], author = '' } = opened[i] ?? {};
					if (!text && names.length === 0) return [];
					return [{ id: line.id, channel_id: from.room.id, author_name: author, created_at: line.created_at, body: text, folded: fold(text), names, veiled: [text, ...names].some((words) => offence(words) !== '') }];
				});
				lines = [...lines, ...fresh].sort((a, b) => b.id - a.id);
				from.before = batch.lines.at(-1)?.id ?? from.before;
				from.more = batch.more;
			}
		} catch {
			failed = true;
		}
		running = false;
		if (!stopped) show();
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		/** What somebody has typed. Goes on loading if what is there is not enough. */
		look(text: string) {
			stopped = false;
			wanted = text.trim().length >= 2 ? text.trim() : '';
			if (rooms.length === 0) return;
			if (wanted) void run();
			show();
		},
		stop() {
			stopped = true;
		}
	};
}

/** Newest first, each message once: the server finds its file, this device its text. */
export function mergeHits(server: readonly CrewHit[], own: readonly CrewHit[]): CrewHit[] {
	const byId = new Map(own.map((hit) => [hit.id, hit]));
	for (const hit of server) byId.set(hit.id, { ...hit, body: byId.get(hit.id)?.body ?? hit.body, veiled: hit.veiled || byId.get(hit.id)?.veiled });
	return [...byId.values()].sort((a, b) => b.id - a.id).slice(0, MOST_HITS);
}
