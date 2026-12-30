import { t } from '@lingui/core/macro';
import { DEFAULT_FILTER, type CrewFilter } from './filter';
import { beganAt, isMissedCall } from './calls';
import { CrewError, problemOf, isTemporary, type CrewApi, type Draft } from './api';
import type { DeviceCache } from './deviceCache';
import { mentionsName } from './format';
import { createLines, type Lines } from './lines';
import { addNewer, addOlder, applyChanges, applyLive, findMessage, lastMessage, logFrom, lostPictures, missedIn, placeOf, type ChannelLog, type Mark } from './log';
import type { Live, LiveOptions, LiveStatus } from './live';
import { recordingIn, trackOf, type Track } from './player';
import { isRecording, type Recording, type Take } from './recording';
import { lockFile, type Enclosure } from './enclosures';
import type { Envelope, Letter } from './sealing';
import { applyRun, type AgentEvent } from './runs';
import type { Sealer } from './sealer';
import { createTyper, createTypists, type Typist } from './typing';
import type { AgentRun, ChannelAgent, CrewAgent, CrewChannel, CrewEvent, CrewMe, CrewInvitation, CrewMember, CrewMessage, CrewPerson, CrewReply, CrewRequest, CrewServer, CrewState, NoteCounts, SentRequest, VoiceEvent, VoicePerson } from './types';

export interface OutgoingImage {
	/** Address of the picture on this device, for the preview */
	url: string;
	width: number;
	height: number;
	blob: Blob;
	/** Set once it is uploaded */
	id?: string;
	/** … and what opens it there, if it was encrypted */
	key?: string;
}

export interface OutgoingFile extends Partial<Recording> {
	name: string;
	size: number;
	blob: Blob;
	id?: string;
	key?: string;
	/** Of a voice message: under this its sound lies on this device until it is sent */
	kept?: string;
}

export interface Outgoing {
	client_id: string;
	channel_id: string;
	body: string;
	reply?: CrewReply;
	images: OutgoingImage[];
	files: OutgoingFile[];
	/** How much of its files is up, 0 to 1 */
	progress?: number;
	created_at: string;
	/** `waiting` tries again by itself, `failed` was refused and needs a decision */
	state: 'sending' | 'waiting' | 'failed';
	problem?: string;
}

export interface CrewView {
	status: 'loading' | 'ready' | 'failed';
	problem: string | null;
	live: LiveStatus;
	me: CrewMe | null;
	/** Whether images can be sent */
	images: boolean;
	/** All agents there are, and the models owners may choose from */
	agents: readonly CrewAgent[];
	models: CrewState['models'];
	/** What this account may spend on agents in a day, in dollars */
	dailyUsd: number;
	/** How many agents of their own somebody may have */
	agentsPerUser: number;
	/** Servers with an account of their own */
	serverAi: NonNullable<CrewState['server_ai']>;
	servers: readonly CrewServer[];
	/** Servers that wait for an answer of this account */
	invitations: readonly CrewInvitation[];
	/** Strangers who want to write, and those this account has asked */
	requests: readonly CrewRequest[];
	sentRequests: readonly SentRequest[];
	blocked: readonly CrewPerson[];
	filter: CrewFilter;
	/** Others see when this account is writing, and it sees that of them */
	showsTyping: boolean;
	/** The same for what was read, between two people */
	showsReads: boolean;
	/** The server lets this account set up keys, see keyring.ts */
	encryption: boolean;
	/** Agents may read what this account writes */
	aiAgreed: boolean;
	/** Reports in the own list, those with news, and for the superadmin those to decide */
	reports: number;
	reportNews: number;
	openReports: number;
	channels: readonly CrewChannel[];
	/** What was said last between two people, by channel. Missing as long as nobody knows. */
	lines: Lines;
	/** The channel on screen */
	openId: string | null;
	log: ChannelLog | null;
	logProblem: string | null;
	loadingOlder: boolean;
	loadingNewer: boolean;
	/** Last message read before the channel was opened, for the line "Neu" */
	unreadAfter: number | null;
	members: readonly CrewMember[];
	/** Agents that belong to the channel */
	channelAgents: readonly ChannelAgent[];
	/** How much they have kept there */
	notes: NoteCounts;
	/** Agents at work there right now */
	runs: readonly AgentRun[];
	pending: readonly Outgoing[];
	/** Voice messages that are recorded and not sent, per channel. Mostly one, the field shows the first. */
	takes: Readonly<Record<string, readonly Take[]>>;
	/** Who talks where, per channel */
	voices: Readonly<Record<string, readonly VoicePerson[]>>;
	/** Since when, by the clock of this device. A call that still rings is not in it. */
	since: Readonly<Record<string, number>>;
	/** Who is writing, per channel: in the open one, and between two people everywhere */
	typing: Readonly<Record<string, readonly Typist[]>>;
	/** Message to scroll to. `nonce` makes the same one count again, `line` wants the line "Neu" above it on top. */
	jump: { id: number; nonce: number; line?: boolean } | null;
	/** Channels that count as read although somebody has not gone back to where they had stopped */
	marks: Readonly<Record<string, Mark>>;
}

export interface CrewDeps {
	api: CrewApi;
	cache: DeviceCache;
	connect: (options: LiveOptions) => Live;
	/** Account the page was opened with */
	userId: string;
	token: () => string | null;
	onDenied: () => void;
	/** For the conversation this device is in, see call.ts */
	onVoice?: (event: VoiceEvent | { t: 'ready' }) => void;
	onRun?: (event: AgentEvent) => void;
	/** Opens and closes what goes between two people, see sealer.ts */
	sealer?: Pick<Sealer, 'concerns' | 'open' | 'openLast' | 'outdated' | 'closes' | 'seal' | 'mark'>;
	/** Keys have changed, on another device or with somebody else. Also after a time without a connection. */
	onKeys?: () => void | Promise<void>;
	/** Attachments that are gone, without `files` all of the channel */
	onLost?: (channel: string, files?: readonly string[]) => void;
	newId?: () => string;
}

const NO_NOTES: NoteCounts = { memories: 0, skills: 0, proposals: 0 };
const RETRY_MS = 6000;
const SAVE_MS = 1500;
const SYNC_MS = 120;
/** Logs kept in memory, the ones opened last */
const MAX_LOGS = 12;
const MAX_UNHEARD = 300;

/** The owner released the earlier messages: the log has to start over, they lie before its beginning. */
const releasesHistory = (messages: readonly CrewMessage[]) => messages.some((m) => m.author_kind === 'system' && m.body === 'history');

/**
 * Everything Crew does without a surface: loading, listening, sending, catching up. The page
 * reads it with useSyncExternalStore.
 */
export function createCrewSession(deps: CrewDeps) {
	const { api, cache, userId, newId = () => crypto.randomUUID() } = deps;
	let view: CrewView = {
		status: 'loading',
		problem: null,
		live: 'connecting',
		me: null,
		images: false,
		agents: [],
		models: [],
		dailyUsd: 0,
		agentsPerUser: 0,
		serverAi: {},
		servers: [],
		invitations: [],
		requests: [],
		sentRequests: [],
		blocked: [],
		filter: DEFAULT_FILTER,
		showsTyping: true,
		showsReads: true,
		encryption: false,
		aiAgreed: false,
		reports: 0,
		reportNews: 0,
		openReports: 0,
		channels: [],
		lines: {},
		openId: null,
		log: null,
		logProblem: null,
		loadingOlder: false,
		loadingNewer: false,
		unreadAfter: null,
		members: [],
		channelAgents: [],
		notes: NO_NOTES,
		runs: [],
		pending: [],
		takes: {},
		voices: {},
		since: {},
		typing: {},
		jump: null,
		marks: {}
	};
	const listeners = new Set<() => void>();
	const logs = new Map<string, ChannelLog>();
	const rosters = new Map<string, { members: readonly CrewMember[]; channelAgents: readonly ChannelAgent[]; notes: NoteCounts }>();
	const runs = new Map<string, readonly AgentRun[]>();
	let outbox: Outgoing[] = [];
	const sending = new Set<string>();
	/** Files on their way, by message */
	const uploads = new Map<string, AbortController>();
	const catching = new Map<string, Promise<void>>();
	/** What is being decrypted, one after the other per channel */
	const turns = new Map<string, Promise<void>>();
	/** Whether the line "Neu" may still move: until something was read in the open channel */
	let lineOpen = false;
	/** Questions for the state on their way. Before the answer nobody knows what is unread, so nothing counts as read. */
	let asking = 0;
	/** The channel whose end was on screen meanwhile */
	let seen: string | null = null;
	/** Counts openings, a slow answer for the channel before must not end up in this one */
	let opening = 0;
	/** Done once the open channel has loaded */
	let arrival: Promise<void> = Promise.resolve();
	let nonce = 0;
	let live: Live | null = null;
	let stopped = false;
	let syncTimer: ReturnType<typeof setTimeout> | undefined;
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	const unsaved = new Set<string>();
	/** Not in the view alone: what ends a recording may be that the page goes away, and that changes no more */
	let takes: CrewView['takes'] = {};
	/**
	 * Voice messages somebody has read past here without playing them. What was read on another
	 * device is not in it: there it was seen, and may have been heard.
	 */
	const unheard = new Set<number>();
	const typer = createTyper((frame) => live?.say(frame) ?? false);
	const typists = createTypists((typing) => set({ typing }));
	const lines = createLines({
		ask: () => api.lines(),
		open: async (id, line) => deps.sealer?.openLast(roomOf(id), line) ?? line,
		show: (next) => {
			set({ lines: next });
			saveSoon();
		}
	});

	function set(change: Partial<CrewView>) {
		if (stopped) return;
		view = { ...view, ...change };
		for (const listener of listeners) listener();
	}

	const channelOf = (id: string | null) => view.channels.find((c) => c.id === id);
	const isPair = (id: string) => channelOf(id)?.kind === 'direct';

	function setChannel(id: string, change: (channel: CrewChannel) => CrewChannel) {
		set({ channels: view.channels.map((c) => (c.id === id ? change(c) : c)) });
	}

	function setMark(id: string, mark?: Mark) {
		if (!mark && !view.marks[id]) return;
		const { [id]: _, ...others } = view.marks;
		set({ marks: mark ? { ...others, [id]: mark } : others });
	}

	/** Requests, blocks and reports. Missing in what an older app or server has stored. */
	const safetyOf = (state: CrewState) => ({
		requests: state.requests ?? [],
		sentRequests: state.sent_requests ?? [],
		blocked: state.blocked ?? [],
		filter: state.filter ?? DEFAULT_FILTER,
		showsTyping: state.typing ?? true,
		showsReads: state.receipts ?? true,
		encryption: state.encryption ?? false,
		aiAgreed: state.ai_agreed ?? false,
		reports: state.reports ?? 0,
		reportNews: state.report_news ?? 0,
		openReports: state.open_reports ?? 0
	});

	// ---- Copy on this device

	function saveSoon(channel?: string) {
		if (channel) unsaved.add(channel);
		clearTimeout(saveTimer);
		saveTimer = setTimeout(save, SAVE_MS);
	}

	function save() {
		clearTimeout(saveTimer);
		// After signing out nothing may be written any more
		if (stopped || deps.token() === null) return;
		if (view.me) void cache.saveState(userId, { me: view.me, servers: [...view.servers], invitations: [...view.invitations], requests: [...view.requests], sent_requests: [...view.sentRequests], blocked: [...view.blocked], filter: view.filter, typing: view.showsTyping, receipts: view.showsReads, encryption: view.encryption, ai_agreed: view.aiAgreed, channels: [...view.channels], images: view.images, agents: [...view.agents], models: view.models, server_ai: view.serverAi });
		void cache.saveLines(userId, lines.kept());
		for (const id of unsaved) {
			const log = logs.get(id);
			if (log) void cache.saveLog(userId, id, log);
		}
		unsaved.clear();
	}

	function saveOutbox() {
		// Attachments are too large to keep, a message with one has to be sent while the page is open. A voice message is on the device already.
		const kept = outbox
			.filter((o) => o.images.length === 0 && o.files.every((file) => file.kept))
			.map((o) => ({ ...o, files: o.files.map(({ blob: _, ...file }) => file), state: 'waiting' as const }));
		if (deps.token() !== null) void cache.saveOutbox(userId, kept);
	}

	/** What waited when the page was closed, with the sound of its voice messages. */
	async function loadOutbox(): Promise<Outgoing[]> {
		// Kept by an app that did not know files yet
		const waiting = ((await cache.outbox<Outgoing[]>(userId)) ?? []).map((o) => ({ ...o, files: o.files ?? [] }));
		for (const file of waiting.flatMap((o) => o.files)) file.blob = (await cache.recording(file.kept!))!;
		return waiting.filter((o) => o.files.every((file) => file.blob));
	}

	// ---- Voice messages

	function setTakes(channel: string, next: readonly Take[]) {
		const { [channel]: _, ...others } = takes;
		takes = next.length > 0 ? { ...others, [channel]: next } : others;
		set({ takes });
		if (deps.token() !== null) void cache.saveTakes(userId, Object.values(takes).flat());
	}

	/** Takes it out of its channel. Its sound stays where it is. */
	function takeOut({ id, channel }: Take): boolean {
		const here = takes[channel] ?? [];
		if (!here.some((t) => t.id === id)) return false;
		setTakes(channel, here.filter((t) => t.id !== id));
		deps.onLost?.(channel, [id]);
		return true;
	}

	function dropTake(take: Take) {
		if (takeOut(take)) void cache.dropRecording(take.id);
	}

	async function loadTakes() {
		const kept: Record<string, readonly Take[]> = {};
		for (const take of (await cache.takes(userId)) ?? []) {
			const blob = await cache.recording(take.id);
			if (blob && !takes[take.channel]?.some((t) => t.id === take.id)) kept[take.channel] = [...(kept[take.channel] ?? []), { ...take, blob }];
		}
		for (const [channel, more] of Object.entries(takes)) kept[channel] = [...(kept[channel] ?? []), ...more];
		takes = kept;
		set({ takes });
	}

	/** Nobody has played it here so far, and it is new to this account or was when this device showed it. */
	function isUnheard(message: CrewMessage): boolean {
		if (message.author_id === userId || !recordingIn(message)) return false;
		return unheard.has(message.id) || message.id > (channelOf(message.channel_id)?.last_read_id ?? Infinity);
	}

	function saveUnheard() {
		for (const id of unheard) {
			if (unheard.size <= MAX_UNHEARD) break;
			unheard.delete(id);
		}
		if (deps.token() !== null) void cache.saveUnheard(userId, [...unheard]);
	}

	// ---- Encrypted texts

	const roomOf = (id: string) => channelOf(id) ?? { id, kind: 'direct' as const, name: '' };

	/** Nothing else of the channel gets in between: a message that comes in meanwhile waits until the one before it is there. */
	function inTurn(id: string, act: () => Promise<void>): Promise<void> {
		const mine = (turns.get(id) ?? Promise.resolve()).then(act).finally(() => {
			if (turns.get(id) === mine) turns.delete(id);
		});
		turns.set(id, mine);
		return mine;
	}

	/** Decrypts what the server has sent and hands it on. Without anything to decrypt that happens at once. */
	function opened<T extends { messages: readonly CrewMessage[] }>(id: string, from: T, apply: (from: Omit<T, 'messages'> & { messages: CrewMessage[] }) => void): Promise<void> | void {
		const { sealer } = deps;
		const closed = sealer?.concerns(channelOf(id), from.messages);
		if (!closed && !turns.has(id)) return apply({ ...from, messages: [...from.messages] });
		return inTurn(id, async () => {
			const messages = closed ? await sealer!.open(roomOf(id), from.messages) : [...from.messages];
			if (!stopped) apply({ ...from, messages });
		});
	}

	/** Tries again what could not be read here, with the keys there are now. Also what those keys say something else about. */
	function reopen(id: string) {
		const { sealer } = deps;
		const all = () => logs.get(id)?.blocks.flatMap((b) => b.messages) ?? [];
		if (!sealer?.concerns(channelOf(id), all())) return;
		void inTurn(id, async () => {
			const again = await sealer.outdated(roomOf(id), all());
			const messages = again.length > 0 ? await sealer.open(roomOf(id), again) : [];
			const log = logs.get(id);
			if (stopped || !log || messages.length === 0) return;
			setLog(id, messages.reduce((now, message) => (findMessage(now, message.id) ? applyLive(now, now.rev, message).log : now), log));
		});
	}

	// ---- Logs

	function setLog(id: string, log: ChannelLog) {
		logs.delete(id);
		logs.set(id, log);
		for (const old of logs.keys()) {
			if (logs.size <= MAX_LOGS) break;
			if (old !== view.openId) logs.delete(old);
		}
		saveSoon(id);
		if (isPair(id)) lines.from(id, log);
		const mark = view.marks[id];
		if (mark && placeOf(log, mark.after) === 'here') setMark(id);
		if (id === view.openId) set({ log, logProblem: null });
	}

	/** After something has changed in the channel, not only what is loaded of it. */
	function changeLog(id: string, before: ChannelLog, after: ChannelLog) {
		setLog(id, after);
		const lost = lostPictures(before, after);
		if (lost.length === 0) return;
		void cache.dropImages(id, lost);
		deps.onLost?.(id, lost);
	}

	async function loadNewest(id: string, mine: number) {
		try {
			const page = await api.page(id);
			if (stopped) return;
			await opened(id, page, (page) => setLog(id, logFrom(page)));
		} catch (error) {
			if (mine === opening) set({ logProblem: problemOf(error) });
		}
	}

	/** Asks for everything that happened since the number of the log. One at a time per channel. */
	function catchUp(id: string): Promise<void> {
		const running = catching.get(id);
		// The running one may have asked before the change happened, so another one follows
		const next = (running ?? Promise.resolve()).then(async () => {
			const log = logs.get(id);
			if (!log || stopped) return;
			try {
				let anew: ChannelLog | undefined;
				await opened(id, await api.changes(id, log.rev), (changes) => {
					const current = logs.get(id);
					if (!current || stopped) return;
					const merged = releasesHistory(changes.messages) ? null : applyChanges(current, changes);
					if (merged) changeLog(id, current, merged);
					else anew = current;
				});
				if (!anew) return;
				await loadNewest(id, opening);
				changeLog(id, anew, logs.get(id) ?? anew);
			} catch {
				// Without a connection the next "ready" asks again
			}
		});
		const entry = next.finally(() => {
			if (catching.get(id) === entry) catching.delete(id);
		});
		catching.set(id, entry);
		return entry;
	}

	async function loadRoster(id: string) {
		try {
			const { members, agents, active, notes } = await api.roster(id);
			const roster = { members, channelAgents: agents, notes };
			rosters.set(id, roster);
			// Problems only live here. What is at work the server knows best.
			setRuns(id, [...(runs.get(id) ?? []).filter((r) => r.state === 'failed'), ...active]);
			if (id === view.openId) set(roster);
		} catch {}
	}

	function setRuns(id: string, next: readonly AgentRun[]) {
		if (next.length > 0) runs.set(id, next);
		else runs.delete(id);
		if (id === view.openId) set({ runs: next });
	}

	function onAgent(event: AgentEvent) {
		setRuns(event.channel, applyRun(runs.get(event.channel) ?? [], event));
	}

	// ---- State

	function takeState(state: CrewState) {
		const before = new Map(view.channels.map((c) => [c.id, c]));
		const channels = state.channels.map((given) => {
			const known = before.get(given.id);
			// The answer may be older than what came in live meanwhile, and nobody unreads anything
			const c = state.receipts !== false && (known?.peer_read_id ?? 0) > (given.peer_read_id ?? 0) ? { ...given, peer_read_id: known!.peer_read_id } : given;
			// What was read here a moment ago may not have reached the server yet
			return known && known.last_read_id > c.last_read_id && known.last_read_id >= c.last_message_id ? { ...c, last_read_id: known.last_read_id, unread: 0, mentions: 0 } : c;
		});
		set({ status: 'ready', problem: null, me: state.me, servers: state.servers, invitations: state.invitations, ...safetyOf(state), images: state.images, agents: state.agents, models: state.models, dailyUsd: state.daily_usd ?? 0, agentsPerUser: state.agents_per_user ?? 0, serverAi: state.server_ai ?? {}, voices: state.voice ?? {}, since: Object.fromEntries(Object.entries(state.voice_ages ?? {}).map(([id, age]) => [id, beganAt(view.since[id], age, Date.now())])), channels });
		// A log can be here before anybody knows that it is one between two people
		for (const [id, log] of logs) if (isPair(id)) lines.from(id, log);
		drawLine();
		if (!view.showsTyping) typists.clear();
		for (const id of logs.keys()) if (!channels.some((c) => c.id === id)) forget(id);
		saveSoon();
	}

	async function refresh() {
		asking++;
		try {
			takeState(await api.state());
		} catch (error) {
			if (view.status !== 'ready') set({ status: 'failed', problem: problemOf(error) });
		}
		// Those with their end on this device catch up by themselves
		if (lines.misses(view.channels.filter((c) => logs.get(c.id)?.moreAfter ?? true))) void lines.load(view.channels);
		if (--asking > 0) return;
		const id = seen;
		seen = null;
		if (id && id === view.openId) markRead();
	}

	/** The copy on the device does not know what came in meanwhile, only the server does. */
	function drawLine() {
		const channel = channelOf(view.openId);
		if (!lineOpen || !channel) return;
		const after = view.marks[channel.id]?.after ?? (channel.unread > 0 ? channel.last_read_id : view.unreadAfter);
		if (view.unreadAfter !== after) set({ unreadAfter: after });
	}

	/** The newest message is on screen. */
	function markRead() {
		const channel = channelOf(view.openId);
		const last = view.log && !view.log.moreAfter ? lastMessage(view.log) : undefined;
		if (!channel || !last || last.id <= channel.last_read_id) return;
		if (asking > 0) {
			seen = channel.id;
			return;
		}
		lineOpen = false;
		const passed = view.log!.blocks.flatMap((b) => b.messages).filter((m) => m.id > channel.last_read_id && isUnheard(m) && !unheard.has(m.id));
		if (passed.length > 0) {
			for (const { id } of passed) unheard.add(id);
			saveUnheard();
		}
		// What lies above the loaded part nobody has seen: the way back there stays
		const missed = missedIn(view.log!, channel, view.marks[channel.id]);
		if (missed > 0) setMark(channel.id, { after: view.marks[channel.id]?.after ?? channel.last_read_id, count: missed });
		setChannel(channel.id, (c) => ({ ...c, last_read_id: last.id, unread: 0, mentions: 0 }));
		saveSoon();
		api.markRead(channel.id, last.id).catch(() => {});
	}

	function syncSoon() {
		clearTimeout(syncTimer);
		syncTimer = setTimeout(() => void refresh(), SYNC_MS);
	}

	function forget(id: string) {
		logs.delete(id);
		rosters.delete(id);
		runs.delete(id);
		setMark(id);
		lines.forget(id);
		unsaved.delete(id);
		void cache.drop(id);
		deps.onLost?.(id);
	}

	function lose(id: string) {
		forget(id);
		for (const item of outbox.filter((o) => o.channel_id === id)) dropOutgoing(item.client_id);
		for (const take of takes[id] ?? []) dropTake(take);
		set({ channels: view.channels.filter((c) => c.id !== id) });
		if (view.openId === id) close();
	}

	// ---- Live

	/** Only devices that have a channel on screen hear who is writing there. */
	const look = () => void live?.say({ t: 'look', channel: view.openId ?? '' });

	function onEvent(event: CrewEvent) {
		switch (event.t) {
			case 'ready':
				// Who has stopped meanwhile nobody has said, and the server does not know this connection yet
				typists.clear();
				if (view.openId) look();
				// Whatever came in without a connection is new here as well
				lineOpen = true;
				void refresh();
				for (const id of logs.keys()) void catchUp(id);
				// Pieces of an answer went by meanwhile
				if (view.openId) void loadRoster(view.openId);
				sendAll();
				deps.onVoice?.(event);
				void deps.onKeys?.();
				break;
			case 'keys':
				void deps.onKeys?.();
				break;
			case 'voice':
				if (event.a === 'people') {
					const { [event.channel]: known, ...others } = view.since;
					set({
						voices: { ...view.voices, [event.channel]: event.people },
						since: event.age_ms === undefined ? others : { ...others, [event.channel]: beganAt(known, event.age_ms, Date.now()) }
					});
				}
				deps.onVoice?.(event);
				break;
			case 'sync':
				syncSoon();
				if (event.channel && logs.has(event.channel)) void catchUp(event.channel);
				// Of a server: somebody came, went or has another role in all of its channels
				if (view.openId && (event.channel ? event.channel === view.openId : event.server && event.server === channelOf(view.openId)?.server_id)) void loadRoster(view.openId);
				break;
			case 'gone':
				lose(event.channel);
				break;
			case 'read': {
				const channel = channelOf(event.channel);
				if (!channel || event.read_id <= channel.last_read_id) break;
				if (event.read_id >= channel.last_message_id) setChannel(channel.id, (c) => ({ ...c, last_read_id: event.read_id, unread: 0, mentions: 0 }));
				else syncSoon();
				break;
			}
			case 'seen':
				if (view.showsReads) setChannel(event.channel, (c) => ({ ...c, peer_read_id: Math.max(c.peer_read_id ?? 0, event.read_id) }));
				saveSoon();
				break;
			case 'typing':
				if (!event.on) typists.done(event.channel, event.user);
				else if (view.showsTyping) typists.writes(event.channel, { id: event.user, name: event.name, ...(event.voice && { voice: true }) });
				break;
			case 'agent':
				onAgent(event);
				deps.onRun?.(event);
				break;
			case 'message':
				void opened(event.channel, { messages: event.message ? [event.message] : [] }, ({ messages }) => onMessage(event.channel, event.rev, messages[0]));
		}
	}

	function onMessage(id: string, rev: number, message?: CrewMessage) {
		if (message && releasesHistory([message]) && logs.has(id)) void loadNewest(id, opening);
		const log = logs.get(id);
		if (log) {
			const { log: next, gap } = applyLive(log, rev, message);
			if (next !== log) changeLog(id, log, next);
			if (gap) void catchUp(id);
		}
		if (isPair(id) && (log?.moreAfter ?? true) && !lines.heard(id, rev, message)) void lines.load(view.channels);
		const channel = channelOf(id);
		// Somebody writes for the first time
		if (!channel && message) syncSoon();
		if (!channel || !message || message.deleted || message.id <= channel.last_message_id) return;
		typists.done(id, message.author_id);
		const mine = message.author_id === userId;
		const counts = !mine && (message.author_kind !== 'system' || isMissedCall(message)) && !view.blocked.some((p) => p.user_id === message.author_id);
		setChannel(id, (c) => ({
			...c,
			last_message_id: message.id,
			last_message_at: message.created_at,
			closed: false,
			// The first one changes the conversation over
			...(message.sealed && { sealed: true }),
			unread: c.unread + (counts ? 1 : 0),
			mentions: c.mentions + (counts && mentionsName(message.body, view.me?.username ?? '') ? 1 : 0)
		}));
		// Came in while nobody was looking: shows where to go on reading. The app for Android keeps the focus in the background.
		if (counts && id === view.openId && (document.visibilityState === 'hidden' || !document.hasFocus())) {
			lineOpen = true;
			if (channel.unread === 0 && !view.marks[id]) set({ unreadAfter: channel.last_read_id });
		}
		if (mine) dropOutgoing(message.client_id, message);
		saveSoon();
	}

	// ---- Sending

	function setOutbox(next: Outgoing[]) {
		outbox = next;
		showOutbox();
		saveOutbox();
	}

	const showOutbox = () => set({ pending: outbox.filter((o) => o.channel_id === view.openId) });

	const change = (id: string, part: Partial<Outgoing>) => setOutbox(outbox.map((o) => (o.client_id === id ? { ...o, ...part } : o)));

	/** It is sent, then `message` is what became of it, or nobody wants to send it any more. */
	function dropOutgoing(id: string, message?: CrewMessage) {
		const item = outbox.find((o) => o.client_id === id);
		if (!item) return;
		setOutbox(outbox.filter((o) => o !== item));
		for (const [i, file] of item.files.entries()) {
			if (!file.kept) continue;
			// Whoever listens to it again does not have to load it
			const sent = message?.files?.[i];
			if (sent) void cache.saveImage(item.channel_id, sent, file.blob);
			void cache.dropRecording(file.kept);
			deps.onLost?.(item.channel_id, [file.kept]);
		}
	}

	/**
	 * Messages with files wait in a row of their own: what is written meanwhile must not wait for
	 * 25 MB. A voice message is small and part of what somebody says, it keeps its place.
	 */
	const laneOf = (o: Outgoing) => (o.files.some((file) => !isRecording(file)) ? `${o.channel_id}:files` : o.channel_id);

	/** Uploads an attachment, encrypted if the message will be. One that is up already does not go again. */
	async function put(channel: string, one: OutgoingImage | OutgoingFile, closes: boolean, open: () => Promise<{ id: string }>, onProgress: (part: number) => void = () => {}, signal = new AbortController().signal): Promise<void> {
		// The two have got their keys since it went up
		if (one.id && !!one.key !== closes) one.id = one.key = undefined;
		if (one.id) return;
		if (!closes) {
			one.id = (await open()).id;
			return;
		}
		const { blob, key } = await lockFile(one.blob);
		one.id = (await api.uploadSealed(channel, blob, onProgress, signal)).id;
		one.key = key;
	}

	/** What an encrypted text says about its attachments */
	function enclosuresOf({ images, files }: Outgoing): string | undefined {
		const list: Enclosure[] = [
			...images.map(({ id, key, blob, width, height }) => ({ id: id!, key: key!, size: blob.size, width, height })),
			...files.map(({ id, key, size, name, length_ms, wave }) => ({ id: id!, key: key!, size, name, ...(length_ms && { length_ms, wave }) }))
		];
		return list.length > 0 ? JSON.stringify(list) : undefined;
	}

	/** Sends the files of a message. */
	async function sendFiles(item: Outgoing, closes: boolean): Promise<string[]> {
		const total = item.files.reduce((sum, file) => sum + file.size, 0);
		const stop = new AbortController();
		uploads.set(item.client_id, stop);
		let done = 0;
		let shown = 0;
		try {
			for (const file of item.files) {
				const onProgress = (part: number) => {
					const progress = (done + part * file.size) / total;
					if (progress - shown < 0.01 && progress < 1) return;
					shown = progress;
					outbox = outbox.map((o) => (o.client_id === item.client_id ? { ...o, progress } : o));
					showOutbox();
				};
				await put(item.channel_id, file, closes, () => api.uploadFile(item.channel_id, file.blob, file.name, onProgress, stop.signal, isRecording(file) ? file : undefined), onProgress, stop.signal);
				done += file.size;
			}
		} finally {
			uploads.delete(item.client_id);
		}
		return item.files.map((file) => file.id!);
	}

	/**
	 * Sends a text the way it has to go out. If the server knows newer keys the device looks for them
	 * and tries once more. `must`: it was encrypted before, or what belongs to it is. Whatever has
	 * happened since, it does not go out readable then.
	 */
	async function sealed<T>(id: string, name: string, letter: Letter, must: boolean, send: (envelope: Envelope | undefined) => Promise<T>): Promise<T> {
		const seal = async () => {
			const envelope = (await deps.sealer?.seal(roomOf(id), name, letter)) ?? undefined;
			if (must && !envelope) throw new CrewError(409, t`Das lässt sich gerade nicht verschlüsseln. Unverschlüsselt schicken wir es nicht.`);
			must = !!envelope;
			return envelope;
		};
		try {
			return await send(await seal());
		} catch (error) {
			if (!(error instanceof CrewError) || error.status !== 412) throw error;
			await deps.onKeys?.();
			return send(await seal());
		}
	}

	/** What a text says about the message it answers. Of a readable one also what it said, the server could change that. */
	const answering = (reply: CrewReply | undefined): Pick<Letter, 'answers' | 'quote'> =>
		reply ? { answers: reply.client_id, ...(!reply.sealed && { quote: { by: reply.author_id ?? '', text: reply.body } }) } : {};

	/** One after the other per channel, so that they arrive in the order they were written. */
	async function sendNext(lane: string): Promise<void> {
		if (sending.has(lane) || stopped) return;
		const next = outbox.find((o) => laneOf(o) === lane && o.state !== 'failed');
		if (!next) return;
		const channel = next.channel_id;
		sending.add(lane);
		let again = true;
		try {
			change(next.client_id, { state: 'sending', problem: undefined });
			const closes = next.images.length + next.files.length > 0 && !!(await deps.sealer?.closes(roomOf(channel)));
			const images: string[] = [];
			for (const image of next.images) {
				await put(channel, image, closes, () => api.upload(channel, image.blob));
				images.push(image.id!);
			}
			const files = await sendFiles(next, closes);
			// Taken back in the last moment
			if (!outbox.some((o) => o.client_id === next.client_id)) throw new Error('discarded');
			const draft: Draft = { client_id: next.client_id, body: next.body, reply_to: next.reply?.id, images, files };
			const letter = { text: next.body, ...answering(next.reply), files: closes ? enclosuresOf(next) : undefined };
			const message = await sealed(channel, next.client_id, letter, closes, (envelope) => api.send(channel, envelope ? { ...draft, body: '', images: closes ? [] : images, files: closes ? [...images, ...files] : files, sealed: envelope } : draft));
			await opened(channel, { messages: [message] }, ({ messages: [message] }) => onMessage(channel, message.rev, message));
			dropOutgoing(next.client_id);
		} catch (error) {
			if (!outbox.some((o) => o.client_id === next.client_id)) {
				// Taken back meanwhile, the next one goes on
			} else if (isTemporary(error)) {
				again = false;
				change(next.client_id, { state: 'waiting' });
				clearTimeout(retryTimer);
				retryTimer = setTimeout(sendAll, RETRY_MS);
			} else {
				change(next.client_id, { state: 'failed', problem: problemOf(error) });
			}
		} finally {
			sending.delete(lane);
		}
		if (again) await sendNext(lane);
	}

	function sendAll() {
		for (const lane of new Set(outbox.map(laneOf))) void sendNext(lane);
	}

	function post(id: string, body: string, reply: CrewReply | undefined, images: OutgoingImage[], files: OutgoingFile[]) {
		const item: Outgoing = { client_id: newId(), channel_id: id, body: body.trim(), reply, images, files, created_at: new Date().toISOString(), state: 'sending' };
		setOutbox([...outbox, item]);
		if (id === view.openId) {
			typer.sent();
			// Whoever writes has seen what is there
			markRead();
			set({ unreadAfter: null });
		}
		setMark(id);
		// Old problems of agents are over with the next question
		setRuns(id, (runs.get(id) ?? []).filter((r) => r.state !== 'failed'));
		void sendNext(laneOf(item));
	}

	// ---- Opening

	function close() {
		opening++;
		typer.stop();
		set({ openId: null, log: null, logProblem: null, members: [], channelAgents: [], notes: NO_NOTES, runs: [], pending: [], jump: null, unreadAfter: null });
		look();
	}

	/** Loads the channel and shows it, what is known of it at once. */
	async function enter(id: string): Promise<void> {
		const mine = ++opening;
		typer.stop();
		const known = logs.get(id);
		// Back from a jump into the past the channel starts at its end again
		const log = known && !known.moreAfter ? known : null;
		set({
			openId: id,
			log,
			logProblem: null,
			loadingOlder: false,
			loadingNewer: false,
			unreadAfter: null,
			members: rosters.get(id)?.members ?? [],
			channelAgents: rosters.get(id)?.channelAgents ?? [],
			notes: rosters.get(id)?.notes ?? NO_NOTES,
			runs: runs.get(id) ?? [],
			pending: outbox.filter((o) => o.channel_id === id),
			jump: null
		});
		look();
		lineOpen = true;
		drawLine();
		void loadRoster(id);
		if (log) {
			reopen(id);
			return catchUp(id);
		}
		const kept = await cache.log(userId, id);
		if (mine !== opening) return;
		if (kept && !logs.has(id)) {
			setLog(id, kept);
			reopen(id);
			return catchUp(id);
		}
		await loadNewest(id, mine);
	}

	/** Puts a changed message into the log at once, the live event then finds it there. */
	async function changeMessage(action: () => Promise<CrewMessage>): Promise<void> {
		const message = await action();
		await opened(message.channel_id, { messages: [message] }, ({ messages: [message] }) => onMessage(message.channel_id, message.rev, message));
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		/** Can run again after stop(): in development React mounts every page twice. */
		async start() {
			stopped = false;
			live?.stop();
			live = deps.connect({
				url: api.liveUrl(),
				token: deps.token,
				onEvent,
				onStatus: (status) => set({ live: status }),
				onDenied: deps.onDenied
			});
			const [state, waiting, passed, kept] = await Promise.all([cache.state(userId), loadOutbox(), cache.unheard(userId), cache.lines(userId), loadTakes()]);
			for (const id of passed ?? []) unheard.add(id);
			if (kept) lines.restore(kept);
			if (waiting.length > 0 && !stopped) {
				outbox = [...waiting.filter((o) => !outbox.some((known) => known.client_id === o.client_id)), ...outbox];
				set({ pending: outbox.filter((o) => o.channel_id === view.openId) });
			}
			// Without servers it is from an app that did not know them yet, its channels would have no place
			if (state?.servers && view.status === 'loading' && !stopped) set({ status: 'ready', me: state.me, servers: state.servers, invitations: state.invitations, ...safetyOf(state), channels: state.channels, images: state.images, agents: state.agents, models: state.models, serverAi: state.server_ai ?? {} });
			await refresh();
			sendAll();
		},

		stop() {
			save();
			typists.clear();
			stopped = true;
			clearTimeout(syncTimer);
			clearTimeout(retryTimer);
			live?.stop();
			live = null;
		},

		retryStart: refresh,

		say: (frame: object) => live?.say(frame) ?? false,

		/** Opening the same channel again waits for the first time: otherwise its answer would replace what somebody has jumped to meanwhile. */
		open(id: string): Promise<void> {
			if (view.openId === id) return arrival;
			arrival = enter(id);
			return arrival;
		},

		close,

		async loadOlder() {
			const { openId: id, log } = view;
			const first = log?.blocks[0]?.messages[0];
			if (!id || !log?.moreBefore || !first || view.loadingOlder) return;
			const mine = opening;
			set({ loadingOlder: true });
			try {
				await opened(id, await api.page(id, { before: first.id }), (page) => {
					if (mine === opening && view.log) setLog(id, addOlder(view.log, page));
				});
			} catch {
				// Scrolling up again asks once more
			} finally {
				if (mine === opening) set({ loadingOlder: false });
			}
		},

		/** After a jump into the past: the way back to the newest messages. */
		async loadNewer() {
			const { openId: id, log } = view;
			const last = log && lastMessage(log);
			if (!id || !log?.moreAfter || !last || view.loadingNewer) return;
			const mine = opening;
			set({ loadingNewer: true });
			try {
				await opened(id, await api.page(id, { after: last.id }), (page) => {
					if (mine !== opening || !view.log) return;
					const next = addNewer(view.log, page);
					setLog(id, next);
					if (!next.moreAfter) void catchUp(id);
				});
			} catch {
			} finally {
				if (mine === opening) set({ loadingNewer: false });
			}
		},

		async toNewest() {
			const { openId: id, log } = view;
			if (id && log?.moreAfter) await loadNewest(id, opening);
		},

		/** Shows a message, from a search or a quote, also if it is far back. */
		async jumpTo(messageId: number): Promise<boolean> {
			const { openId: id } = view;
			if (!id) return false;
			const mine = opening;
			if (!view.log || !findMessage(view.log, messageId)) {
				const page = await api.page(id, { around: messageId }).catch(() => null);
				if (!page || mine !== opening) return false;
				if (!page.messages.some((m) => m.id === messageId)) return false;
				await opened(id, page, (page) => mine === opening && setLog(id, logFrom(page)));
				if (mine !== opening) return false;
			}
			set({ jump: { id: messageId, nonce: ++nonce } });
			return true;
		},

		/** Goes back to the first unread message, with some of what was read before it. False without an answer. */
		async toUnread(): Promise<boolean> {
			const channel = channelOf(view.openId);
			if (!channel) return false;
			const mine = opening;
			const after = view.marks[channel.id]?.after ?? channel.last_read_id;
			const page = await api.page(channel.id, { around: Math.max(after, 1) }).catch(() => null);
			if (!page) return false;
			if (mine !== opening) return true;
			setMark(channel.id);
			const first = page.messages.find((m) => m.id > after && m.author_id !== userId);
			if (!first) return true;
			await opened(channel.id, page, (page) => mine === opening && setLog(channel.id, logFrom(page)));
			if (mine !== opening) return true;
			set({ unreadAfter: after, jump: { id: first.id, nonce: ++nonce, line: true } });
			return true;
		},

		/** Whoever does not want to go back there. */
		skipUnread() {
			if (!view.openId) return;
			markRead();
			setMark(view.openId);
			set({ unreadAfter: null });
		},

		markRead,

		/** Everything in these channels counts as read, without opening them. */
		readAll(ids: readonly string[]) {
			for (const id of ids) {
				const channel = channelOf(id);
				if (!channel || channel.unread === 0) continue;
				setMark(id);
				setChannel(id, (c) => ({ ...c, last_read_id: c.last_message_id, unread: 0, mentions: 0 }));
				if (id === view.openId) set({ unreadAfter: null });
				api.markRead(id, channel.last_message_id).catch(() => {});
			}
			saveSoon();
		},

		send(body: string, reply: CrewReply | undefined, images: OutgoingImage[], files: OutgoingFile[] = []) {
			if (view.openId) post(view.openId, body, reply, images, files);
		},

		/** With every moment of a recording. The others see that somebody speaks. */
		speaks(channel: string) {
			if (!view.showsTyping) return;
			// The server does not learn what kind of message comes afterwards, so it must not hear of it before
			if (channelOf(channel)?.sealed) typer.wrote(channel, '…');
			else typer.speaks(channel);
		},

		/** Nobody speaks any more, sent or not. */
		quiet: () => typer.stop(),

		/** Keeps a voice message until it is sent or thrown away, also when the page is closed. `instead`: takes the place of that one. */
		keepTake(take: Take, instead?: Take) {
			const here = takes[take.channel] ?? [];
			if (deps.token() !== null) void cache.saveRecording(take.id, take.blob);
			setTakes(take.channel, here.some((t) => t.id === instead?.id) ? here.map((t) => (t.id === instead?.id ? take : t)) : [...here, take]);
			if (!instead) return;
			void cache.dropRecording(instead.id);
			deps.onLost?.(take.channel, [instead.id]);
		},

		dropTake,

		sendTake(take: Take, reply: CrewReply | undefined) {
			if (!takeOut(take)) return;
			const { id: kept, channel, name, length_ms, wave, blob } = take;
			post(channel, '', reply, [], [{ name, size: blob.size, blob, kept, length_ms, wave }]);
		},

		isUnheard,

		/** Somebody listens to it. */
		heard(channel: string, id: number) {
			if (!unheard.delete(id)) return;
			saveUnheard();
			// Only to have it drawn again
			if (channel === view.openId) set({});
		},

		/** The next voice message in a channel that nobody has played yet. */
		nextUnheard(channel: string, after: number): Track | null {
			const messages = logs.get(channel)?.blocks.flatMap((b) => b.messages) ?? [];
			const message = messages.find((m) => m.id > after && isUnheard(m) && !view.blocked.some((p) => p.user_id === m.author_id));
			return message ? trackOf(message) : null;
		},

		/** With every change of the message somebody is writing in the open channel */
		wrote(text: string) {
			if (view.openId && view.showsTyping) typer.wrote(view.openId, text);
		},

		retry(clientId: string) {
			change(clientId, { state: 'sending', problem: undefined });
			const item = outbox.find((o) => o.client_id === clientId);
			if (item) void sendNext(laneOf(item));
		},

		/** Also takes back what is still on its way up. */
		discard(clientId: string) {
			dropOutgoing(clientId);
			uploads.get(clientId)?.abort();
		},

		/** The same for a voice message, but it lies in the field again and can still be sent. */
		takeBack(clientId: string) {
			const item = outbox.find((o) => o.client_id === clientId);
			const [file] = item?.files ?? [];
			if (!item || !file || !isRecording(file) || !file.kept) return;
			setOutbox(outbox.filter((o) => o !== item));
			uploads.get(clientId)?.abort();
			const { name, length_ms, wave, blob, kept } = file;
			setTakes(item.channel_id, [{ id: kept, channel: item.channel_id, name, length_ms, wave, blob }, ...(takes[item.channel_id] ?? [])]);
		},

		/** Ends the work of the agents in the open channel. */
		async stopAgents() {
			if (view.openId) await api.stop(view.openId);
		},

		dismissRun(run: string) {
			const id = view.openId;
			if (id) setRuns(id, (runs.get(id) ?? []).filter((r) => r.run !== run));
		},

		/** The keys are here now, or others than before */
		reopen() {
			logs.forEach((_, id) => reopen(id));
			if (Object.values(view.lines).some((line) => line.lock)) void lines.load(view.channels);
		},

		edit: (message: CrewMessage, body: string) =>
			changeMessage(() => {
				// Later than the version before, also if this device is behind the time
				const letter = { text: body, ...answering(message.reply), files: message.enclosed, at: Math.max(Date.now(), (message.at ?? 0) + 1), first: message.first ?? message.at ?? Date.parse(message.created_at) };
				return sealed(message.channel_id, message.client_id, letter, !!message.sealed, (envelope) => api.edit(message.id, body, envelope));
			}),
		remove: (id: number) => changeMessage(() => api.remove(id)),

		/** For the superadmin, who does not run the channel. */
		moderate: (id: number) => changeMessage(() => api.adminRemove(id)),

		/** Shows at once, and goes back if the server says no. */
		async react(message: CrewMessage, key: string) {
			const on = !message.reactions.some((r) => r.key === key && r.user_id === userId);
			const show = (reactions: CrewMessage['reactions']) => {
				const log = logs.get(message.channel_id);
				const current = log && findMessage(log, message.id);
				if (log && current) setLog(message.channel_id, applyLive(log, log.rev, { ...current, reactions }).log);
			};
			show(on ? [...message.reactions, { key, user_id: userId }] : message.reactions.filter((r) => r.key !== key || r.user_id !== userId));
			try {
				await changeMessage(async () => api.react(message.id, (await deps.sealer?.mark(roomOf(message.channel_id), message, key)) ?? key, on));
			} catch (error) {
				show(message.reactions);
				throw error;
			}
		},

		/** Runs something that changes channels, then loads the list anew. */
		async run<T>(action: (api: CrewApi) => Promise<T>): Promise<T> {
			const result = await action(api);
			await refresh();
			if (view.openId) void loadRoster(view.openId);
			return result;
		},

		lose
	};
}

export type CrewSession = ReturnType<typeof createCrewSession>;
