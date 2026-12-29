import { t } from '@lingui/core/macro';
import { CrewError, problemOf } from './api';
import { BEST_WISH, type Wish } from './media';
import { devicePictures, linesOf, pictureProblem, preferVp9, qualityOf, shapeOf, soundRate, voiceRate, type Facing, type PictureKind, type Pictures, type Shot } from './pictures';
import { grantedTo, losesVoice, needlesslySmall, qualityBetween, readingOf, ROOM_FOR, roomOf, sentOf, type Quality, type Reading, type Sent } from './quality';
import { usesRelay } from './relayCheck';
import type { CallSound } from './sound';
import { withStereo } from './stereo';
import type { VoiceEvent, VoicePerson, VoiceSignal } from './types';

export type LinkState = 'connecting' | 'on' | 'lost';

export interface CallPerson extends VoicePerson {
	me: boolean;
	speaking: boolean;
	/** Whether the sound of this person arrives */
	link: LinkState;
	/** What there is to see of them, null without a picture */
	views: Record<PictureKind, MediaStream | null>;
	/** How good the line to them is right now, null for oneself and before the first reading */
	quality: Quality | null;
	/** The last minutes, the newest at the end */
	history: readonly Quality[];
}

/** `starting` lasts until the browser has asked and the server has agreed */
export type PictureState = 'off' | 'starting' | 'on';

export interface CallView {
	/** Channel of the conversation this device is in, or is just entering */
	channel: string | null;
	state: 'idle' | 'starting' | 'on';
	muted: boolean;
	/** The system has taken the microphone away: a phone call, another app, the locked screen */
	micLost: boolean;
	camera: PictureState;
	screen: PictureState;
	/** Which camera of a phone */
	facing: Facing;
	/** How large the own pictures really go out, null while they do not */
	sending: Record<PictureKind, Sent | null>;
	people: readonly CallPerson[];
	problem: string | null;
}

export interface CallDeps {
	/** Sends a frame over the live connection, false without one */
	say: (frame: object) => boolean;
	ice: () => Promise<RTCIceServer[]>;
	sound: CallSound;
	pictures?: Pictures;
	userId: string;
	connect?: (config: RTCConfiguration) => RTCPeerConnection;
	newId?: () => string;
	now?: () => number;
}

/** Ways out of a connection, in the order in which every offer names them. An older app only has the voice. */
interface Ways {
	voice?: RTCRtpSender;
	camera?: RTCRtpSender;
	screen?: RTCRtpSender;
	/** What a shared tab plays */
	sound?: RTCRtpSender;
}

interface Link {
	tag: string;
	pc: RTCPeerConnection;
	out: Ways;
	views: Record<PictureKind, MediaStream | null>;
	screenSound: MediaStream | null;
	/** One change of the quality after the other, the browser refuses two at once */
	tuning: Promise<void>;
	sharpening?: ReturnType<typeof setTimeout>;
	sharpenedAt: number;
	/** What the camera got on this line lately, see roomOf */
	granted: number[];
	/** For what happened in between, see qualityBetween */
	readings: Reading[];
	/** Ways that came before the description they belong to */
	waiting: RTCIceCandidateInit[] | null;
	since: number;
	brokenAt: number | null;
}

const TICK_MS = 120;
const JOIN_TIMEOUT_MS = 12_000;
/** So long two devices may take to find each other */
const CONNECT_MS = 10_000;
/** A connection often heals by itself */
const HEAL_MS = 4000;
const ICE_AGE_MS = 30 * 60_000;
/** Attempts without a sound after which the page says that it does not work */
const GIVE_UP = 3;
const SPEAKING_LEVEL = 0.012;
const SPEAKING_HOLD_MS = 350;

/** See sharpen() */
const SHARPEN_AFTER_MS = 1800;
const SHARPEN_MS = 800;
const SHARPEN_AGAIN_MS = 8000;
/** So long the browser needs to find out what a line can do */
const EXPLORE_MS = 2500;
/** Places in every offer, see link() */
const MIDS: Record<PictureKind, string> = { camera: '1', screen: '2' };
const SOUND_PART = 3;
/** The same limit as on the server, CrewCamerasMax */
const MAX_CAMERAS = 4;
/** After switching on, a list that was already on its way may still say that it is off */
const SETTLE_MS = 3000;

/** How often the lines are measured, and how much of it is kept: three minutes */
const MEASURE_MS = 2000;
const KEPT = 90;
/** Readings a loss is counted over */
const SPAN = 5;

const NO_RELAY = t`Gespräche gehen gerade nicht. Der Weg über Cloudflare fehlt, und ohne ihn könnten andere deine IP-Adresse sehen.`;

const NO_HISTORY: readonly Quality[] = [];
const NO_VIEWS = { camera: null, screen: null };
const NOT_SENDING: CallView['sending'] = { camera: null, screen: null };
const IDLE: CallView = { channel: null, state: 'idle', muted: false, micLost: false, camera: 'off', screen: 'off', facing: 'user', sending: NOT_SENDING, people: [], problem: null };

/** Player for what a shared screen plays, next to the voice of the same person */
const screenPlayer = (id: string) => `${id}:screen`;

function micProblem(error: unknown): string {
	const name = error instanceof Error ? error.name : '';
	if (name === 'NotAllowedError' || name === 'SecurityError') return t`Kein Zugriff auf das Mikrofon. Erlaube es für diese Seite in den Einstellungen.`;
	if (name === 'NotFoundError' || name === 'OverconstrainedError') return t`Kein Mikrofon gefunden.`;
	if (name === 'NotReadableError' || name === 'AbortError') return t`Das Mikrofon ist gerade von einer anderen App belegt.`;
	return t`Das Mikrofon ließ sich nicht starten.`;
}

/**
 * The conversation of this device, without a surface. The sound goes from device to device, but
 * only over the relay of Cloudflare: on a direct way everybody could see the IP address of
 * everybody else. The server introduces them. Of two devices always the one that came later calls,
 * and every attempt starts from scratch: one way for the beginning, for a change of network and
 * for everything that breaks.
 */
export function createCall(deps: CallDeps) {
	const { say, sound, pictures = devicePictures, userId, connect = (config) => new RTCPeerConnection(config), newId = () => crypto.randomUUID(), now = Date.now } = deps;
	let view = IDLE;
	let me = '';
	let list: readonly VoicePerson[] = [];
	const links = new Map<string, Link>();
	/** Attempts since the last time it worked */
	const tries = new Map<string, number>();
	const askedAt = new Map<string, number>();
	/** Ways that came before the offer they belong to, by tag */
	const early = new Map<string, RTCIceCandidateInit[]>();
	const heardAt = new Map<string, number>();
	let servers: { list: RTCIceServer[]; at: number } | null = null;
	let ticker: ReturnType<typeof setInterval> | undefined;
	let joining: ReturnType<typeof setTimeout> | undefined;
	/** Counts conversations: a late answer must not end up in the next one */
	let round = 0;
	const mine: Record<PictureKind, { shot: Shot; view: MediaStream; since: number; agreed: boolean } | null> = { ...NO_VIEWS };
	/** The question to the browser whose answer still counts */
	const asked = { camera: 0, screen: 0 };
	let asks = 0;
	/** What somebody wants to send, as far as it is allowed here */
	let wish: Wish = BEST_WISH;
	/** Whether this device looks at the pictures of the others */
	let watching = false;
	/** By device, it goes on when a connection has to be made anew */
	const measured = new Map<string, readonly Quality[]>();
	let measuredAt = 0;
	/** Devices that do not look at ours right now */
	const blind = new Set<string>();
	/** Whose shared sound is playing */
	const heardScreens = new Set<string>();
	const listeners = new Set<() => void>();
	const kinds: readonly PictureKind[] = ['camera', 'screen'];

	function set(change: Partial<CallView>) {
		view = { ...view, ...change };
		for (const listener of listeners) listener();
	}

	const frame = (action: string, more: object = {}) => say({ t: 'voice', a: action, channel: view.channel, id: me, ...more });
	const signal = (to: string, data: VoiceSignal) => void frame('signal', { to, data });

	// ---- Connections

	const placeOf = (id: string) => list.findIndex((p) => p.id === id);
	const iCall = (id: string) => placeOf(me) > placeOf(id);

	function unlink(id: string) {
		const link = links.get(id);
		if (!link) return;
		links.delete(id);
		link.pc.onicecandidate = link.pc.ontrack = link.pc.onconnectionstatechange = null;
		link.pc.close();
		clearTimeout(link.sharpening);
		sound.silence(id);
		playScreens();
	}

	/** Fails without a relay: then there is no conversation. The one from before is good for at least another day. */
	async function ways(): Promise<RTCIceServer[]> {
		if (servers && now() - servers.at <= ICE_AGE_MS) return servers.list;
		try {
			const list = await deps.ice();
			if (!list.some(usesRelay)) throw new CrewError(503, NO_RELAY);
			servers = { list, at: now() };
		} catch (error) {
			if (!servers) throw error;
			servers = { ...servers, at: now() };
		}
		return servers.list;
	}

	/** `calling` lays out all the ways, the other side finds them in the offer. */
	async function link(id: string, tag: string, calling: boolean): Promise<Link | null> {
		unlink(id);
		const mine = round;
		const iceServers = await ways();
		const stream = sound.stream();
		if (mine !== round || placeOf(id) < 0 || !stream) return null;
		unlink(id);
		const pc = connect({ iceServers, iceTransportPolicy: 'relay', bundlePolicy: 'max-bundle' });
		const entry: Link = { tag, pc, out: {}, views: { ...NO_VIEWS }, screenSound: null, tuning: Promise.resolve(), readings: [], sharpenedAt: 0, granted: [], waiting: [], since: now(), brokenAt: null };
		links.set(id, entry);
		tries.set(id, (tries.get(id) ?? 0) + 1);
		for (const track of stream.getAudioTracks()) pc.addTrack(track, stream);
		// Empty ways from the start: switching a camera on later needs no new agreement, the voice just goes on
		if (calling) {
			for (const kind of ['video', 'video', 'audio']) pc.addTransceiver(kind, { direction: 'sendrecv', streams: [stream] });
			preferVp9(pc.getTransceivers()[2]);
		}
		pc.onicecandidate = ({ candidate }) => candidate && signal(id, { kind: 'way', tag, candidate: candidate.toJSON() });
		pc.ontrack = ({ transceiver, track }) => {
			const stream = new MediaStream([track]);
			switch (pc.getTransceivers().indexOf(transceiver)) {
				case 0:
					sound.play(id, stream);
					break;
				case 1:
					entry.views.camera = stream;
					break;
				case 2:
					entry.views.screen = stream;
					break;
				case 3:
					entry.screenSound = stream;
					playScreens();
			}
			draw();
		};
		pc.onconnectionstatechange = () => {
			if (links.get(id) !== entry) return;
			if (pc.connectionState === 'connected') {
				tries.delete(id);
				entry.brokenAt = null;
				tuneAll();
			} else if (pc.connectionState === 'failed') entry.brokenAt = 0;
			else if (pc.connectionState === 'disconnected') entry.brokenAt ??= now();
			draw();
		};
		return entry;
	}

	/** After the first agreement: from here on every way can be used. */
	function openWays(entry: Link) {
		const [voice, camera, screen, tab] = entry.pc.getTransceivers();
		for (const way of [camera, screen, tab]) if (way) way.direction = 'sendrecv';
		if (screen && !entry.out.voice) preferVp9(screen);
		entry.out = { voice: voice?.sender, camera: camera?.sender, screen: screen?.sender, sound: tab?.sender };
		send(entry);
	}

	/** Puts what this device shows into a connection, or takes it out again. */
	function send(entry: Link) {
		const { out } = entry;
		const shown = (kind: PictureKind) => (mine[kind]?.agreed ? mine[kind].shot : null);
		const put = (sender: RTCRtpSender | undefined, track: MediaStreamTrack | null | undefined) => {
			if (!sender || sender.track === (track ?? null)) return;
			void sender.replaceTrack(track ?? null).catch(() => {});
			if (track && sender === out.camera) sharpen(entry);
		};
		put(out.camera, shown('camera')?.picture);
		put(out.screen, shown('screen')?.picture);
		put(out.sound, shown('screen')?.sound);
	}

	/**
	 * A camera begins small, because the browser does not know yet how much gets through, and then
	 * takes 20 seconds to grow. Once it has found out, one moment at full size is enough.
	 */
	function sharpen(entry: Link, after = SHARPEN_AFTER_MS) {
		const hold = (preference?: 'maintain-resolution') => {
			entry.tuning = entry.tuning.then(async () => {
				const settings = entry.out.camera?.getParameters() as (RTCRtpSendParameters & { degradationPreference?: string }) | undefined;
				if (!settings?.encodings?.length) return;
				if (preference) settings.degradationPreference = preference;
				else delete settings.degradationPreference;
				await entry.out.camera!.setParameters(settings).catch(() => {});
			});
		};
		clearTimeout(entry.sharpening);
		entry.sharpenedAt = now();
		entry.granted = [];
		entry.sharpening = setTimeout(() => {
			hold('maintain-resolution');
			entry.sharpening = setTimeout(hold, SHARPEN_MS);
		}, after);
	}

	function sendAll() {
		for (const entry of links.values()) send(entry);
		tuneAll();
	}

	async function setQuality(sender: RTCRtpSender | undefined, wanted: RTCRtpEncodingParameters) {
		const settings = sender?.getParameters();
		if (!sender || !settings?.encodings?.length) return;
		const now: Record<string, unknown> = { ...settings.encodings[0] };
		if (Object.entries(wanted).every(([key, value]) => now[key] === value)) return;
		Object.assign(settings.encodings[0], wanted);
		await sender.setParameters(settings).catch(() => {});
	}

	const watchers = () => [...links].filter(([id, { pc }]) => pc.connectionState === 'connected' && !blind.has(id)).length;
	const wanted = (kind: PictureKind, { out, granted }: Link) => qualityOf(kind, watchers(), wish, shapeOf(mine[kind]!.shot.picture), { room: roomOf(granted), lines: linesOf(out.camera) });

	/** The more devices look at a picture, the smaller it goes out. To those that do not look nothing goes. */
	function tuneAll() {
		const ready = [...links].filter(([, { pc }]) => pc.connectionState === 'connected');
		for (const [id, entry] of ready) {
			const active = !blind.has(id);
			entry.tuning = entry.tuning.then(async () => {
				await setQuality(entry.out.voice, { maxBitrate: voiceRate(ready.length, wish, losesVoice(measured.get(id) ?? NO_HISTORY)) });
				for (const kind of ['camera', 'screen'] as const) if (mine[kind]) await setQuality(entry.out[kind], { active, ...wanted(kind, entry) });
				if (mine.screen?.shot.sound) await setQuality(entry.out.sound, { maxBitrate: soundRate(ready.length, wish) });
			});
		}
	}

	/** The sound of a shared tab belongs to the conversation, also for those who look elsewhere. */
	function playScreens() {
		for (const { id, screen } of list) {
			const stream = screen ? links.get(id)?.screenSound : null;
			if (stream && !heardScreens.has(id)) {
				heardScreens.add(id);
				sound.play(screenPlayer(id), stream);
			} else if (!stream && heardScreens.delete(id)) sound.silence(screenPlayer(id));
		}
		for (const id of heardScreens) {
			if (list.some((p) => p.id === id)) continue;
			heardScreens.delete(id);
			sound.silence(screenPlayer(id));
		}
	}

	async function describe(id: string, entry: Link, kind: 'offer' | 'answer') {
		const { sdp = '' } = kind === 'offer' ? await entry.pc.createOffer() : await entry.pc.createAnswer();
		// A browser that does not like the change still takes its own words
		await entry.pc.setLocalDescription({ type: kind, sdp: withStereo(sdp, SOUND_PART) }).catch(() => entry.pc.setLocalDescription({ type: kind, sdp }));
		if (links.get(id) === entry) signal(id, { kind, tag: entry.tag, sdp: entry.pc.localDescription!.sdp });
	}

	async function accept(entry: Link, type: 'offer' | 'answer', sdp: string) {
		await entry.pc.setRemoteDescription({ type, sdp });
		openWays(entry);
		const early = entry.waiting ?? [];
		entry.waiting = null;
		for (const candidate of early) await entry.pc.addIceCandidate(candidate).catch(() => {});
	}

	/** Makes a connection from scratch, or asks the other device to do it. */
	function reach(id: string) {
		if (!iCall(id)) {
			signal(id, { kind: 'again' });
			return;
		}
		link(id, newId(), true)
			.then((entry) => entry && describe(id, entry, 'offer'))
			.catch((error) => console.warn('crew call:', error));
	}

	async function onSignal(from: string, data: VoiceSignal) {
		if (placeOf(from) < 0) return;
		switch (data.kind) {
			case 'offer': {
				const entry = await link(from, data.tag, false);
				if (!entry) return;
				entry.waiting?.push(...(early.get(data.tag) ?? []));
				early.delete(data.tag);
				await accept(entry, 'offer', data.sdp);
				await describe(from, entry, 'answer');
				break;
			}
			case 'answer': {
				const entry = links.get(from);
				if (entry?.tag === data.tag && entry.pc.signalingState === 'have-local-offer') await accept(entry, 'answer', data.sdp);
				break;
			}
			case 'way': {
				const entry = links.get(from);
				if (entry?.tag !== data.tag) {
					early.set(data.tag, [...(early.get(data.tag) ?? []), data.candidate].slice(-50));
					// Of attempts that were given up nobody asks for them any more
					if (early.size > 20) early.delete(early.keys().next().value!);
				}
				else if (entry.waiting) entry.waiting.push(data.candidate);
				else await entry.pc.addIceCandidate(data.candidate).catch(() => {});
				break;
			}
			case 'again': {
				const entry = links.get(from);
				// Both sides notice that something is broken, one new attempt is enough
				if (iCall(from) && (!entry || now() - entry.since > HEAL_MS)) reach(from);
				break;
			}
			case 'watch': {
				const entry = links.get(from);
				if (!data.on) blind.add(from);
				// It begins anew for them, just like switching it on
				else if (blind.delete(from) && entry && mine.camera) sharpen(entry);
				tuneAll();
			}
		}
	}

	/** Looks after every connection: what is missing or broken gets another try, more and more slowly. */
	function lookAfter() {
		for (const person of list) {
			if (person.id === me) continue;
			const entry = links.get(person.id);
			if (entry?.pc.connectionState === 'connected') continue;
			const again = Math.max(0, (tries.get(person.id) ?? 0) - 1) * 3000;
			// 0: failed for good, otherwise the moment it began to stutter
			const broken = entry?.brokenAt ?? null;
			const since = Math.max(entry?.since ?? 0, askedAt.get(person.id) ?? 0, broken ?? 0);
			// Whoever waits for the call leaves the first move to the other one
			const patience = (broken === null ? CONNECT_MS : broken === 0 ? 1500 : HEAL_MS) + (iCall(person.id) ? 0 : 2000);
			if (now() - since < patience + again && since > 0) continue;
			if (since === 0) {
				askedAt.set(person.id, now());
				continue;
			}
			askedAt.set(person.id, now());
			reach(person.id);
		}
	}

	// ---- What the page shows

	function draw() {
		const at = now();
		const people = list.map((person): CallPerson => {
			const own = person.id === me;
			const entry = links.get(person.id);
			const on = own || entry?.pc.connectionState === 'connected';
			// A picture of somebody who has switched it off would stand still
			const viewOf = (kind: PictureKind) => (own ? (mine[kind]?.view ?? null) : person[kind] && on ? (entry?.views[kind] ?? null) : null);
			return {
				...person,
				muted: own ? view.muted : person.muted,
				me: own,
				speaking: at - (heardAt.get(person.id) ?? -Infinity) < SPEAKING_HOLD_MS,
				link: on ? 'on' : (tries.get(person.id) ?? 0) > GIVE_UP ? 'lost' : 'connecting',
				views: { camera: viewOf('camera'), screen: viewOf('screen') },
				// Of a line that is broken the last reading says nothing any more
				quality: own || !on ? null : (measured.get(person.id)?.at(-1) ?? null),
				history: measured.get(person.id) ?? NO_HISTORY
			};
		});
		const same =
			people.length === view.people.length &&
			people.every((p, i) => {
				const old = view.people[i];
				return (
					p.id === old.id && p.speaking === old.speaking && p.link === old.link && p.muted === old.muted &&
					p.quality === old.quality && p.history === old.history && !!p.camera === !!old.camera && !!p.screen === !!old.screen && p.views.camera === old.views.camera && p.views.screen === old.views.screen
				);
			});
		if (!same) set({ people });
	}

	function tick() {
		const at = now();
		if (!view.muted && sound.level() > SPEAKING_LEVEL) heardAt.set(me, at);
		for (const [id, { pc }] of links) {
			const level = pc.getReceivers()[0]?.getSynchronizationSources?.()[0]?.audioLevel ?? 0;
			if (level > SPEAKING_LEVEL) heardAt.set(id, at);
		}
		lookAfter();
		if (at - measuredAt >= MEASURE_MS) {
			measuredAt = at;
			void measure();
		}
		draw();
	}

	/** Asks the browser how the lines are doing. What it counts stays on this device. */
	async function measure() {
		const sending = { ...NOT_SENDING };
		let read = false;
		await Promise.all(
			[...links].map(async ([id, entry]) => {
				if (entry.pc.connectionState !== 'connected' || !entry.pc.getStats) return;
				const stats = await entry.pc.getStats().catch(() => null);
				const reading = stats && readingOf(stats.values() as Iterable<never>, now());
				if (!reading || links.get(id) !== entry) return;
				read = true;
				const before = entry.readings[0];
				entry.readings = [...entry.readings, reading].slice(-SPAN);
				if (before) measured.set(id, [...(measured.get(id) ?? []), qualityBetween(before, reading)].slice(-KEPT));
				const small = !!mine.camera && now() - entry.sharpenedAt > SHARPEN_AGAIN_MS && needlesslySmall(stats.values() as Iterable<never>, MIDS.camera, wanted('camera', entry));
				if (small) sharpen(entry, 0);
				const granted = mine.camera && now() - entry.sharpenedAt > EXPLORE_MS ? grantedTo(stats.values() as Iterable<never>, MIDS.camera) : null;
				if (granted !== null) entry.granted = [...entry.granted, granted].slice(-ROOM_FOR);
				for (const kind of kinds) {
					const sent = mine[kind] && sentOf(stats.values() as Iterable<never>, MIDS[kind]);
					if (sent && sent.height > (sending[kind]?.height ?? 0)) sending[kind] = sent;
				}
			})
		);
		if (kinds.some((kind) => (['width', 'height', 'frames'] as const).some((part) => sending[kind]?.[part] !== view.sending[kind]?.[part]))) set({ sending });
		// A shared window has another size by now, or a line has got worse
		if (read) tuneAll();
	}

	function takePeople(people: readonly VoicePerson[]) {
		const before = new Set(list.map((p) => p.id));
		const after = new Set(people.map((p) => p.id));
		list = people;
		for (const id of before) {
			if (after.has(id)) continue;
			unlink(id);
			tries.delete(id);
			askedAt.delete(id);
			blind.delete(id);
			measured.delete(id);
			if (id !== me) sound.chime('left');
		}
		for (const id of after) {
			if (before.has(id) || before.size === 0 || id === me) continue;
			sound.chime('joined');
			// Whoever comes takes it for granted that everybody looks
			if (!watching) signal(id, { kind: 'watch', on: false });
		}
		settleOwn();
		playScreens();
		tuneAll();
		draw();
	}

	// ---- Own camera and screen

	const shows = () => ({ camera: !!mine.camera, screen: !!mine.screen });

	/** The server has the last word on what is shown: only what is in its list goes out. */
	function settleOwn() {
		const own = list.find((p) => p.id === me);
		if (!own) return;
		for (const kind of kinds) {
			const current = mine[kind];
			if (!current) continue;
			if (own[kind] && !current.agreed) {
				current.agreed = true;
				set({ [kind]: 'on' });
				sendAll();
			} else if (!own[kind] && current.agreed && now() - current.since > SETTLE_MS) drop(kind);
		}
	}

	function stop(shot: Shot) {
		for (const track of [shot.picture, shot.sound]) {
			if (!track) continue;
			track.onended = null;
			track.stop();
		}
	}

	/** Without a word to the others */
	function drop(kind: PictureKind) {
		const current = mine[kind];
		mine[kind] = null;
		asked[kind] = 0;
		if (current) stop(current.shot);
		if (view[kind] !== 'off') set({ [kind]: 'off', sending: { ...view.sending, [kind]: null } });
		sendAll();
		draw();
	}

	function hide(kind: PictureKind) {
		if (view[kind] === 'off') return;
		const told = !!mine[kind];
		drop(kind);
		if (told) frame('show', shows());
	}

	function keep(kind: PictureKind, shot: Shot, agreed: boolean) {
		mine[kind] = { shot, view: new MediaStream([shot.picture]), since: now(), agreed };
		// Also the button of the browser ends a shared screen, and a camera can be pulled out
		shot.picture.onended = () => hide(kind);
		if (shot.sound) shot.sound.onended = null;
	}

	// ---- Coming and going

	function end(problem: string | null = null) {
		round++;
		clearInterval(ticker);
		clearTimeout(joining);
		for (const id of [...links.keys()]) unlink(id);
		for (const map of [tries, askedAt, heardAt, early, blind, measured]) map.clear();
		list = [];
		playScreens();
		for (const kind of kinds) {
			const current = mine[kind];
			mine[kind] = null;
			asked[kind] = 0;
			if (current) stop(current.shot);
		}
		sound.close();
		set({ ...IDLE, problem });
	}

	function onEvent(event: VoiceEvent | { t: 'ready' }) {
		if (!view.channel) return;
		if (event.t === 'ready') {
			// The line to the server was gone, the sound may well have gone on
			frame('join', { muted: view.muted, ...shows() });
			return;
		}
		if (event.channel !== view.channel) return;
		switch (event.a) {
			case 'joined':
				clearTimeout(joining);
				// The others have hung up on a device the server does not know any more
				if (event.fresh) for (const id of [...links.keys()]) unlink(id);
				takePeople(event.people);
				if (event.fresh && !watching) for (const person of event.people) if (person.id !== me) signal(person.id, { kind: 'watch', on: false });
				if (view.state === 'starting') sound.chime('joined');
				set({ state: 'on' });
				for (const person of event.people) if (person.id !== me && !links.has(person.id) && iCall(person.id)) reach(person.id);
				break;
			case 'people':
				// Until it is in, a device does not know its place among the others
				if (view.state === 'on' && event.people.some((p) => p.id === me)) takePeople(event.people);
				break;
			case 'signal':
				onSignal(event.from, event.data).catch((error) => console.warn('crew call:', error));
				break;
			case 'refused':
				end(event.problem);
				break;
			case 'blocked':
				drop(event.what);
				set({ problem: event.problem });
				break;
			case 'replaced':
				end(t`Du redest jetzt auf einem anderen Gerät mit.`);
				break;
			case 'ended':
				if (event.hung_up) sound.chime('left');
				end(event.hung_up ? null : t`Das Gespräch ist für dich zu Ende.`);
		}
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		onEvent,

		/** Has to run in a tap: only then the browser asks for the microphone and lets sound out. */
		async join(channel: string) {
			if (view.channel === channel) return;
			if (view.channel) this.leave();
			const mine = ++round;
			me = newId();
			set({ ...IDLE, channel, state: 'starting' });
			try {
				await sound.open(
					(lost) => set({ micLost: lost }),
					(track) => {
						for (const { pc } of links.values()) void pc.getSenders()[0]?.replaceTrack(track).catch(() => {});
					}
				);
			} catch (error) {
				if (mine === round) end(micProblem(error));
				return;
			}
			if (mine !== round) return;
			try {
				await ways();
			} catch (error) {
				if (mine === round) end(error instanceof CrewError ? problemOf(error) : t`Keine Verbindung. Bitte später noch einmal.`);
				return;
			}
			if (mine !== round) return;
			ticker = setInterval(tick, TICK_MS);
			joining = setTimeout(() => end(t`Keine Verbindung. Bitte später noch einmal.`), JOIN_TIMEOUT_MS);
			frame('join', { muted: false });
		},

		leave() {
			if (!view.channel) return;
			frame('leave');
			sound.chime('left');
			end();
		},

		setMuted(muted: boolean) {
			if (!view.channel) return;
			sound.mute(muted);
			set({ muted });
			frame('mute', { muted });
			draw();
		},

		/** Has to run in a tap: only then the browser asks for the camera or for a window to share. */
		async show(kind: PictureKind) {
			if (view.state !== 'on' || view[kind] !== 'off') return;
			// Better before the browser asks than after it
			const others = list.filter((p) => p.id !== me && p[kind]);
			if (others.length >= (kind === 'camera' ? MAX_CAMERAS : 1)) {
				set({ problem: kind === 'camera' ? t`Es sind schon vier Kameras an, mehr gehen nicht.` : t`${others[0].username} teilt gerade schon den Bildschirm.` });
				return;
			}
			// Switched off while the browser still asks, or asked twice: the answer comes too late
			const ask = ++asks;
			asked[kind] = ask;
			set({ [kind]: 'starting' });
			let shot: Shot;
			try {
				shot = await (kind === 'camera' ? pictures.camera(view.facing, wish) : pictures.screen(wish));
			} catch (error) {
				if (asked[kind] === ask) set({ [kind]: 'off', problem: pictureProblem(kind, error) });
				return;
			}
			if (asked[kind] !== ask) {
				stop(shot);
				return;
			}
			keep(kind, shot, false);
			draw();
			// Without a line to the server the next one says it, with everything else
			frame('show', shows());
		},

		hide,

		/** The other camera of a phone. It can only hold one open at a time. */
		async flip() {
			const current = mine.camera;
			if (!current || view.camera !== 'on') return;
			const mineNow = round;
			const facing: Facing = view.facing === 'user' ? 'environment' : 'user';
			set({ camera: 'starting' });
			stop(current.shot);
			try {
				const shot = await pictures.camera(facing, wish);
				if (mineNow !== round || mine.camera !== current) {
					stop(shot);
					return;
				}
				keep('camera', shot, true);
				set({ camera: 'on', facing });
				sendAll();
				draw();
			} catch (error) {
				if (mineNow !== round || mine.camera !== current) return;
				hide('camera');
				set({ problem: pictureProblem('camera', error) });
			}
		},

		/** Whether the pictures of the others are on screen here. If not, they need not send them. */
		watch(on: boolean) {
			if (watching === on) return;
			watching = on;
			if (view.state !== 'on') return;
			for (const person of list) if (person.id !== me) signal(person.id, { kind: 'watch', on });
		},

		/** What is to go out from now on, at once and without a new connection. The same again changes nothing. */
		allow(next: Wish) {
			const last = wish;
			if ((Object.keys(next) as (keyof Wish)[]).every((part) => next[part] === last[part])) return;
			wish = next;
			if (mine.camera && next.camera !== last.camera) pictures.adjust('camera', mine.camera.shot, wish);
			if (mine.screen && (next.frames !== last.frames || next.smooth !== last.smooth)) pictures.adjust('screen', mine.screen.shot, wish);
			tuneAll();
		},

		forgetProblem: () => set({ problem: null }),
		userId
	};
}

export type Call = ReturnType<typeof createCall>;
