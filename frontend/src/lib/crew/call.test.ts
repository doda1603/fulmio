import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCall, type Call } from './call';
import { BEST_WISH } from './media';
import type { Shot } from './pictures';
import type { CallSound } from './sound';
import type { VoiceEvent, VoicePerson } from './types';

type Track = { kind: string; name: string; onended: (() => void) | null; stop: ReturnType<typeof vi.fn>; getSettings: () => object };
const fakeTrack = (kind: string, name = kind): Track => ({ kind, name, onended: null, stop: vi.fn(), getSettings: () => ({ width: 1920, height: 1080 }) });

class FakeSender {
	settings: { encodings: Record<string, unknown>[] } = { encodings: [{}] };
	constructor(public track: Track | null = null) {}
	getParameters = () => structuredClone(this.settings);
	setParameters = vi.fn(async (next: typeof this.settings) => void (this.settings = next));
	replaceTrack = vi.fn(async (track: Track | null) => void (this.track = track));
}

/** Two of these find each other when offer and answer match and the network is open. */
class FakePc {
	static all: FakePc[] = [];
	static network = true;
	static made = 0;
	connectionState = 'new';
	signalingState = 'stable';
	localDescription: { type: string; sdp: string } | null = null;
	onicecandidate: ((e: unknown) => void) | null = null;
	ontrack: ((e: unknown) => void) | null = null;
	onconnectionstatechange: (() => void) | null = null;
	name = `pc${++FakePc.made}`;
	ways: unknown[] = [];
	level = 0;
	/** Nothing is measured unless a test asks for it */
	getStats?: () => Promise<Map<string, object>>;
	ways4: { sender: FakeSender; direction: string }[] = [];
	other: FakePc | null = null;
	/** An app from before the cameras only knows the voice */
	static onlyVoice = false;
	constructor(readonly config: RTCConfiguration) {
		FakePc.all.push(this);
	}
	addTrack(track: Track) {
		this.ways4.push({ sender: new FakeSender(track), direction: 'sendrecv' });
	}
	addTransceiver() {
		this.ways4.push({ sender: new FakeSender(), direction: 'sendrecv' });
	}
	getTransceivers = () => this.ways4;
	getSenders = () => this.ways4.map((w) => w.sender);
	sent = (at: number) => this.ways4[at]?.sender.track?.name ?? null;
	getReceivers = () => [{ getSynchronizationSources: () => [{ audioLevel: this.level }] }];
	createOffer = async () => ({ type: 'offer', sdp: this.name });
	createAnswer = async () => ({ type: 'answer', sdp: this.name });
	async setLocalDescription(description: { type: string; sdp: string }) {
		this.localDescription = description;
		this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
		this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: this.name }) } });
	}
	async setRemoteDescription({ type, sdp }: { type: string; sdp: string }) {
		this.other = FakePc.all.find((pc) => pc.name === sdp) ?? null;
		if (type === 'offer') while (!FakePc.onlyVoice && this.ways4.length < (this.other?.ways4.length ?? 0)) this.ways4.push({ sender: new FakeSender(), direction: 'recvonly' });
		for (const way of this.ways4) this.ontrack?.({ transceiver: way, track: fakeTrack('fremd') });
		if (type !== 'answer') return;
		this.signalingState = 'stable';
		if (!FakePc.network) return;
		this.go('connected');
		FakePc.all.find((pc) => pc.name === sdp)?.go('connected');
	}
	async addIceCandidate(way: unknown) {
		if (this.signalingState === 'closed') throw new Error('closed');
		this.ways.push(way);
	}
	go(state: string) {
		if (this.connectionState === 'closed') return;
		this.connectionState = state;
		this.onconnectionstatechange?.();
	}
	close() {
		this.connectionState = this.signalingState = 'closed';
	}
}

const fakeSound = () => {
	const track = fakeTrack('audio');
	return {
		loud: 0, fail: null as Error | null, chimes: [] as string[], renew: null as null | ((t: unknown) => void), lost: null as null | ((l: boolean) => void),
		async open(this: { fail: Error | null; lost: unknown; renew: unknown }, lost: unknown, renew: unknown) {
			if (this.fail) throw this.fail;
			this.lost = lost;
			this.renew = renew;
		},
		stream: () => ({ getAudioTracks: () => [track] }),
		level(this: { loud: number }) {
			return this.loud;
		},
		mute: vi.fn(), play: vi.fn(), silence: vi.fn(), close: vi.fn(),
		chime(this: { chimes: string[] }, kind: string) {
			this.chimes.push(kind);
		}
	};
};

const TURN = [{ urls: ['turn:x:3478?transport=udp', 'turns:x:443'], username: 'u', credential: 'p' }];

/** The server in miniature: knows the order and passes signals on. */
function room() {
	const devices = new Map<string, { call: Call; online: boolean }>();
	let people: VoicePerson[] = [];
	const deliver = (call: Call, event: VoiceEvent) => void Promise.resolve().then(() => call.onEvent(event));
	const announce = () => {
		for (const { call, online } of devices.values()) if (online) deliver(call, { t: 'voice', a: 'people', channel: 'runde', people: [...people] });
	};
	function join(name: string) {
		const sound = fakeSound();
		const shots: Record<string, Track[]> = { camera: [], screen: [], sound: [] };
		const pictures = {
			fail: null as Error | null, wait: null as Promise<void> | null, shots,
			async take(kind: 'camera' | 'screen', label: string): Promise<Shot> {
				await pictures.wait;
				if (pictures.fail) throw pictures.fail;
				const picture = fakeTrack('video', label);
				const tab = kind === 'screen' ? fakeTrack('audio', `${name}s Tab`) : null;
				shots[kind].push(picture);
				if (tab) shots.sound.push(tab);
				return { picture, sound: tab } as unknown as Shot;
			},
			camera: (facing: string) => pictures.take('camera', `${name} ${facing}`),
			screen: () => pictures.take('screen', `${name}s Bildschirm`),
			adjust: vi.fn()
		};
		const device = { online: true } as { call: Call; online: boolean };
		const say = (frame: object) => {
			const f = frame as { a: string; id: string; to: string; muted: boolean; camera?: boolean; screen?: boolean; data: never };
			if (!device.online) return false;
			if (f.a === 'join') {
				const fresh = !people.some((p) => p.id === f.id);
				if (fresh) people = [...people, { id: f.id, user_id: name, username: name, muted: f.muted, camera: f.camera, screen: f.screen }];
				deliver(device.call, { t: 'voice', a: 'joined', channel: 'runde', fresh, people: [...people] });
				announce();
			} else if (f.a === 'leave') {
				people = people.filter((p) => p.id !== f.id);
				announce();
			} else if (f.a === 'mute') {
				people = people.map((p) => (p.id === f.id ? { ...p, muted: f.muted } : p));
				announce();
			} else if (f.a === 'show') {
				const others = people.filter((p) => p.id !== f.id);
				const camera = f.camera && others.filter((p) => p.camera).length < 4;
				const screen = f.screen && !others.some((p) => p.screen);
				people = people.map((p) => (p.id === f.id ? { ...p, camera, screen } : p));
				announce();
				if (f.screen && !screen) deliver(device.call, { t: 'voice', a: 'blocked', channel: 'runde', what: 'screen', problem: 'Es teilt schon jemand' });
			} else if (f.a === 'signal') {
				const to = devices.get(people.find((p) => p.id === f.to)?.username ?? '');
				if (to?.online) deliver(to.call, { t: 'voice', a: 'signal', channel: 'runde', from: f.id, data: f.data });
			}
			return true;
		};
		device.call = createCall({
			say, userId: name, ice: () => r.ice(), sound: sound as unknown as CallSound, pictures, connect: (config) => new FakePc(config) as unknown as RTCPeerConnection,
			newId: (() => { let n = 0; return () => `${name}-${++n}`; })()
		});
		devices.set(name, device);
		return { call: device.call, sound, device, pictures };
	}
	const r = { ice: async (): Promise<RTCIceServer[]> => TURN };
	return Object.assign(r, { join, forget: () => (people = []), drop: (name: string) => { people = people.filter((p) => p.username !== name); announce(); } });
}

const links = (call: Call) => Object.fromEntries(call.getView().people.filter((p) => !p.me).map((p) => [p.username, p.link]));
const settle = (ms = 50) => vi.advanceTimersByTimeAsync(ms);
const open = () => FakePc.all.filter((pc) => pc.connectionState === 'connected').length;

describe('Gespräch', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		FakePc.all = [];
		FakePc.network = true;
		FakePc.onlyVoice = false;
		vi.stubGlobal('MediaStream', class { constructor(readonly tracks: Track[]) {} });
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	async function three() {
		const r = room();
		const [anna, ben, eva] = ['anna', 'ben', 'eva'].map((name) => r.join(name));
		for (const { call } of [anna, ben, eva]) {
			await call.join('runde');
			await settle();
		}
		return { r, anna, ben, eva };
	}

	it('verbindet jeden mit jedem, mit genau einer Verbindung je Paar', async () => {
		const { anna, ben, eva } = await three();
		expect(links(anna.call)).toEqual({ ben: 'on', eva: 'on' });
		expect(links(ben.call)).toEqual({ anna: 'on', eva: 'on' });
		expect(links(eva.call)).toEqual({ anna: 'on', ben: 'on' });
		expect(FakePc.all.length).toBe(6);
		expect(FakePc.all.every((pc) => pc.ways.length === 1)).toBe(true);
	});

	it('geht nur über Cloudflare, sonst sähen die anderen die IP-Adresse', async () => {
		await three();
		expect(FakePc.all.map((pc) => pc.config.iceTransportPolicy)).toEqual(Array(6).fill('relay'));
	});

	it('beginnt ohne Cloudflare gar nicht erst', async () => {
		const r = room();
		const { call, sound } = r.join('anna');
		for (const list of [[], [{ urls: 'stun:x' }]]) {
			r.ice = async () => list;
			await call.join('runde');
			await settle();
			expect(call.getView()).toMatchObject({ state: 'idle', channel: null, problem: expect.stringContaining('IP-Adresse') });
		}
		expect(sound.close).toHaveBeenCalledTimes(2);
		expect(FakePc.all).toHaveLength(0);
	});

	it('nimmt den alten Zugang weiter, wenn es gerade keinen neuen gibt', async () => {
		const { r, anna, ben } = await three();
		r.ice = async () => [];
		await settle(31 * 60_000);
		r.drop('eva');
		FakePc.all.filter((pc) => pc.connectionState === 'connected').forEach((pc) => pc.go('failed'));
		await settle(20_000);
		expect(links(anna.call)).toEqual({ ben: 'on' });
		expect(links(ben.call)).toEqual({ anna: 'on' });
		expect(FakePc.all.at(-1)!.config).toMatchObject({ iceServers: TURN, iceTransportPolicy: 'relay' });
		// Half an hour in small steps takes a while on a busy computer
	}, 20_000);

	it('legt auf und räumt auf beiden Seiten auf', async () => {
		const { anna, ben, eva } = await three();
		ben.call.leave();
		await settle();
		expect(ben.call.getView()).toMatchObject({ state: 'idle', channel: null, people: [] });
		expect(ben.sound.close).toHaveBeenCalled();
		expect(links(anna.call)).toEqual({ eva: 'on' });
		expect(anna.sound.chimes).toEqual(['joined', 'joined', 'joined', 'left']);
		expect(open()).toBe(2);
		expect(links(eva.call)).toEqual({ anna: 'on' });
	});

	it('baut nach einem Abbruch neu auf, auch wenn nur eine Seite ihn bemerkt', async () => {
		const { anna, ben } = await three();
		const broken = FakePc.all[0];
		broken.go('failed');
		await settle(200);
		expect(Object.values(links(ben.call)).concat(Object.values(links(anna.call)))).toContain('connecting');
		await settle(4000);
		expect(links(anna.call)).toEqual({ ben: 'on', eva: 'on' });
		expect(links(ben.call)).toEqual({ anna: 'on', eva: 'on' });
		expect(open()).toBe(6);
	});

	it('wartet kurz, ob sich eine stockende Verbindung selbst fängt', async () => {
		const { anna } = await three();
		const pc = FakePc.all[0];
		await settle(20_000);
		pc.go('disconnected');
		await settle(2000);
		pc.go('connected');
		await settle(10_000);
		expect(FakePc.all.length).toBe(6);
		expect(links(anna.call)).toEqual({ ben: 'on', eva: 'on' });
	});

	it('sagt nach mehreren Versuchen, dass kein Ton kommt, und versucht es weiter', async () => {
		FakePc.network = false;
		const r = room();
		const anna = r.join('anna');
		const ben = r.join('ben');
		await anna.call.join('runde');
		await ben.call.join('runde');
		await settle(5000);
		expect(links(ben.call)).toEqual({ anna: 'connecting' });
		await settle(60_000);
		expect(links(ben.call)).toEqual({ anna: 'lost' });
		expect(links(anna.call)).toEqual({ ben: 'lost' });
		expect(FakePc.all.length).toBeLessThan(20);
		FakePc.network = true;
		await settle(60_000);
		expect(links(ben.call)).toEqual({ anna: 'on' });
	});

	it('redet weiter, während die Leitung zum Server kurz weg ist', async () => {
		const { anna } = await three();
		anna.device.online = false;
		await settle(3000);
		anna.device.online = true;
		anna.call.onEvent({ t: 'ready' });
		await settle(3000);
		expect(FakePc.all.length).toBe(6);
		expect(links(anna.call)).toEqual({ ben: 'on', eva: 'on' });
	});

	it('findet nach einem Neustart des Servers wieder zusammen', async () => {
		const { r, anna, ben, eva } = await three();
		r.forget();
		for (const { call } of [eva, anna, ben]) {
			call.onEvent({ t: 'ready' });
			await settle();
		}
		await settle(3000);
		for (const { call } of [anna, ben, eva]) expect(Object.values(links(call))).toEqual(['on', 'on']);
		expect(open()).toBe(6);
	});

	it('zeigt, wer spricht, aber nicht, wenn das Mikrofon aus ist', async () => {
		const { anna, ben } = await three();
		anna.sound.loud = 0.2;
		FakePc.all[0].level = 0.2;
		await settle(200);
		const speaking = (call: Call) => call.getView().people.filter((p) => p.speaking).map((p) => p.username);
		expect(speaking(anna.call)).toContain('anna');
		anna.call.setMuted(true);
		await settle(600);
		expect(speaking(anna.call)).not.toContain('anna');
		expect(anna.sound.mute).toHaveBeenLastCalledWith(true);
		expect(ben.call.getView().people.find((p) => p.username === 'anna')?.muted).toBe(true);
	});

	it('meldet die Seite nur, wenn sich etwas ändert', async () => {
		const { anna } = await three();
		await settle(2000);
		const listener = vi.fn();
		anna.call.subscribe(listener);
		await settle(5000);
		expect(listener).not.toHaveBeenCalled();
	});

	it('nimmt nach einer Unterbrechung das neue Mikrofon in jede Verbindung', async () => {
		const { anna } = await three();
		anna.sound.lost?.(true);
		expect(anna.call.getView().micLost).toBe(true);
		anna.sound.renew?.(fakeTrack('audio', 'neu'));
		expect(FakePc.all.filter((pc) => pc.sent(0) === 'neu').length).toBe(2);
		expect(FakePc.all.every((pc) => pc.sent(1) === null)).toBe(true);
	});

	it('erklärt, warum es nicht geht', async () => {
		const r = room();
		const anna = r.join('anna');
		anna.sound.fail = Object.assign(new Error(), { name: 'NotAllowedError' });
		await anna.call.join('runde');
		expect(anna.call.getView()).toMatchObject({ state: 'idle', problem: expect.stringContaining('Erlaube') });
		anna.sound.fail = null;
		anna.device.online = false;
		await anna.call.join('runde');
		await settle(13_000);
		expect(anna.call.getView().problem).toContain('Keine Verbindung');
		anna.device.online = true;
		await anna.call.join('runde');
		await settle();
		anna.call.onEvent({ t: 'voice', a: 'replaced', channel: 'runde' });
		expect(anna.call.getView().problem).toContain('anderen Gerät');
	});

	it('endet ohne Fehlermeldung, wenn der andere bei einem Anruf auflegt', async () => {
		const { anna } = await three();
		anna.call.onEvent({ t: 'voice', a: 'ended', channel: 'runde', hung_up: true });
		expect(anna.call.getView()).toMatchObject({ state: 'idle', problem: null });
		expect(anna.sound.chimes.at(-1)).toBe('left');
	});

	it('misst jede Leitung und vergisst sie mit dem, der geht', async () => {
		const { anna, ben } = await three();
		let received = 0;
		for (const pc of FakePc.all)
			pc.getStats = async () => {
				received += 100;
				return new Map<string, object>([
					['p', { id: 'p', type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.05, localCandidateId: 'l', remoteCandidateId: 'l' }],
					['l', { id: 'l', type: 'local-candidate', candidateType: 'host' }],
					['a', { id: 'a', type: 'inbound-rtp', kind: 'audio', packetsReceived: received, packetsLost: 0 }]
				]);
			};
		const lineTo = (name: string) => anna.call.getView().people.find((p) => p.username === name);
		await settle(2500);
		expect(lineTo('ben')?.quality).toBeNull();
		await settle(8000);
		expect(lineTo('ben')?.quality).toMatchObject({ ping: 50, route: 'local', level: 3 });
		expect(lineTo('ben')!.history.length).toBeGreaterThanOrEqual(3);
		expect(anna.call.getView().people.find((p) => p.me)?.quality).toBeNull();
		// Broken: the last reading must not stand there as if it still counted
		FakePc.network = false;
		FakePc.all[0].go('failed');
		await settle(200);
		expect([lineTo('ben')?.quality, lineTo('eva')?.quality]).toContain(null);
		await settle(400_000);
		expect(Math.max(...anna.call.getView().people.map((p) => p.history.length))).toBeLessThanOrEqual(90);
		ben.call.leave();
		await settle();
		expect(lineTo('ben')).toBeUndefined();
	});

	it('hört nicht auf Signale von jemandem, der nicht im Gespräch ist', async () => {
		const { anna } = await three();
		const before = FakePc.all.length;
		anna.call.onEvent({ t: 'voice', a: 'signal', channel: 'runde', from: 'fremd', data: { kind: 'offer', tag: 'x', sdp: 'x' } });
		await settle();
		expect(FakePc.all.length).toBe(before);
	});

	describe('Bild', () => {
		const seen = (call: Call, kind: 'camera' | 'screen') => call.getView().people.filter((p) => !p.me && p.views[kind]).map((p) => p.username);
		const going = (at: number) => FakePc.all.filter((pc) => pc.connectionState === 'connected').map((pc) => pc.sent(at)).filter(Boolean).sort();
		const encoding = (track: string) => FakePc.all.flatMap((pc) => pc.ways4).filter((w) => w.sender.track?.name === track).map((w) => w.sender.settings.encodings[0]);

		it('zeigt die Kamera allen anderen, ohne eine Verbindung neu aufzubauen', async () => {
			const { anna, ben, eva } = await three();
			void anna.call.show('camera');
			expect(anna.call.getView().camera).toBe('starting');
			await settle();
			expect(anna.call.getView().camera).toBe('on');
			expect(anna.call.getView().people.find((p) => p.me)?.views.camera).not.toBeNull();
			expect(seen(ben.call, 'camera')).toEqual(['anna']);
			expect(seen(eva.call, 'camera')).toEqual(['anna']);
			expect(going(1)).toEqual(['anna user', 'anna user']);
			anna.call.hide('camera');
			await settle();
			expect(seen(ben.call, 'camera')).toEqual([]);
			expect(going(1)).toEqual([]);
			expect(anna.pictures.shots.camera[0].stop).toHaveBeenCalled();
			expect(FakePc.all.length).toBe(6);
		});

		it('zeigt sie auch, wer später kommt, und nach einem Abbruch', async () => {
			const r = room();
			const [anna, ben, eva] = ['anna', 'ben', 'eva'].map((name) => r.join(name));
			await anna.call.join('runde');
			await settle();
			await anna.call.show('camera');
			await settle();
			for (const { call } of [ben, eva]) {
				await call.join('runde');
				await settle();
			}
			expect(seen(eva.call, 'camera')).toEqual(['anna']);
			FakePc.all[0].go('failed');
			await settle(6000);
			expect(links(anna.call)).toEqual({ ben: 'on', eva: 'on' });
			expect(going(1)).toEqual(['anna user', 'anna user']);
		});

		it('teilt den Bildschirm samt Ton, und nur einer zur selben Zeit', async () => {
			const { anna, ben, eva } = await three();
			await anna.call.show('screen');
			await settle();
			expect(seen(eva.call, 'screen')).toEqual(['anna']);
			expect(going(2)).toEqual(['annas Bildschirm', 'annas Bildschirm']);
			expect(going(3)).toEqual(['annas Tab', 'annas Tab']);
			expect(ben.sound.play.mock.calls.filter(([id]) => String(id).endsWith(':screen'))).toHaveLength(1);
			await ben.call.show('screen');
			expect(ben.call.getView()).toMatchObject({ screen: 'off', problem: 'anna teilt gerade schon den Bildschirm.' });
			expect(ben.pictures.shots.screen).toHaveLength(0);
			expect(going(2)).toEqual(['annas Bildschirm', 'annas Bildschirm']);
			// The button of the browser
			anna.pictures.shots.screen[0].onended?.();
			await settle();
			expect(anna.call.getView().screen).toBe('off');
			expect(anna.pictures.shots.sound[0].stop).toHaveBeenCalled();
			expect(ben.sound.silence.mock.calls.some(([id]) => String(id).endsWith(':screen'))).toBe(true);
			await ben.call.show('screen');
			await settle();
			expect(seen(anna.call, 'screen')).toEqual(['ben']);
		});

		it('lässt den Server entscheiden, wenn zwei gleichzeitig teilen', async () => {
			const { anna, ben, eva } = await three();
			await Promise.all([anna.call.show('screen'), ben.call.show('screen')]);
			await settle();
			expect(anna.call.getView().screen).toBe('on');
			expect(ben.call.getView()).toMatchObject({ screen: 'off', problem: 'Es teilt schon jemand' });
			expect(ben.pictures.shots.screen[0].stop).toHaveBeenCalled();
			expect(seen(eva.call, 'screen')).toEqual(['anna']);
		});

		it('schickt nichts an Geräte, die nicht hinsehen, und den anderen mehr', async () => {
			const { anna, ben, eva } = await three();
			for (const { call } of [anna, ben, eva]) call.watch(true);
			await anna.call.show('camera');
			await settle();
			expect(encoding('anna user')).toEqual([expect.objectContaining({ active: true, scaleResolutionDownBy: 1.5 }), expect.objectContaining({ active: true, scaleResolutionDownBy: 1.5 })]);
			ben.call.watch(false);
			await settle();
			expect(encoding('anna user').map((e) => [e.active, e.scaleResolutionDownBy]).sort()).toEqual([[false, 1], [true, 1]]);
			ben.call.watch(true);
			await settle();
			expect(encoding('anna user').every((e) => e.active)).toBe(true);
			expect(FakePc.all[0].ways4[0].sender.settings.encodings[0].maxBitrate).toBe(128_000);
		});

		it('schickt sofort, was jetzt gewünscht oder erlaubt ist, ohne neue Verbindung', async () => {
			const { anna, ben, eva } = await three();
			for (const { call } of [ben, eva]) call.watch(true);
			await anna.call.show('camera');
			await anna.call.show('screen');
			await settle();
			expect(encoding('annas Tab').map((e) => e.maxBitrate)).toEqual([192_000, 192_000]);
			anna.call.allow({ voice: 32, camera: 360, screen: 720, frames: 15, smooth: false });
			await settle();
			expect(encoding('anna user').map((e) => e.scaleResolutionDownBy)).toEqual([3, 3]);
			expect(encoding('annas Bildschirm')).toEqual(Array(2).fill(expect.objectContaining({ scaleResolutionDownBy: 1.5, maxFramerate: 15 })));
			expect(encoding('annas Tab').map((e) => e.maxBitrate)).toEqual([64_000, 64_000]);
			expect(encoding('audio').filter((e) => e.maxBitrate === 32_000)).toHaveLength(2);
			expect(anna.pictures.adjust.mock.calls.map(([kind]) => kind)).toEqual(['camera', 'screen']);
			// The same again is nothing new
			anna.call.allow({ voice: 32, camera: 360, screen: 720, frames: 15, smooth: false });
			anna.call.allow({ ...BEST_WISH, camera: 360, frames: 15 });
			expect(anna.pictures.adjust).toHaveBeenCalledTimes(2);
			expect(FakePc.all.length).toBe(6);
		});

		it('geht nur auf der Leitung herunter, die nicht mitkommt', async () => {
			const { anna, ben, eva } = await three();
			for (const { call } of [ben, eva]) call.watch(true);
			await anna.call.show('camera');
			await settle();
			const own = FakePc.all.filter((pc) => pc.sent(1) === 'anna user');
			const grant = (pc: FakePc, targetBitrate: number) => (pc.getStats = async () => new Map([['k', { id: 'k', type: 'outbound-rtp', kind: 'video', mid: '1', targetBitrate }], ['p', { id: 'p', type: 'candidate-pair', nominated: true, state: 'succeeded' }]]));
			const scales = () => own.map((pc) => pc.ways4[1].sender.settings.encodings[0].scaleResolutionDownBy);
			grant(own[0], 300_000);
			grant(own[1], 2_000_000);
			await settle(7000);
			expect(scales()).toEqual([3, 1.5]);
			grant(own[0], 2_000_000);
			await settle(6000);
			expect(scales()).toEqual([3, 1.5]);
			await settle(8000);
			expect(scales()).toEqual([1.5, 1.5]);
		});

		it('sagt, womit das Bild wirklich hinausgeht, und vergisst es mit der Kamera', async () => {
			const { anna, ben } = await three();
			ben.call.watch(true);
			await anna.call.show('camera');
			for (const [i, pc] of FakePc.all.entries())
				pc.getStats = async () => new Map([['k', { id: 'k', type: 'outbound-rtp', kind: 'video', mid: '1', frameWidth: 640, frameHeight: 360 + i, framesPerSecond: 30 }], ['p', { id: 'p', type: 'candidate-pair', nominated: true, state: 'succeeded' }]]);
			await settle(2500);
			expect(anna.call.getView().sending).toEqual({ camera: { width: 640, height: expect.any(Number), frames: 30 }, screen: null });
			expect(ben.call.getView().sending).toEqual({ camera: null, screen: null });
			anna.call.hide('camera');
			expect(anna.call.getView().sending.camera).toBeNull();
		});

		it('hält kurz nach dem Start die volle Größe und regelt dann wieder selbst', async () => {
			const { anna, ben, eva } = await three();
			for (const { call } of [ben, eva]) call.watch(true);
			await anna.call.show('camera');
			await settle(1000);
			const holding = () => FakePc.all.map((pc) => pc.ways4[1]?.sender).filter((s) => s?.track).map((s) => (s!.settings as { degradationPreference?: string }).degradationPreference);
			expect(holding()).toEqual([undefined, undefined]);
			await settle(1000);
			expect(holding()).toEqual(['maintain-resolution', 'maintain-resolution']);
			await settle(1000);
			expect(holding()).toEqual([undefined, undefined]);
			// Nothing else got lost on the way
			expect(encoding('anna user').every((e) => e.active && e.scaleResolutionDownBy === 1.5)).toBe(true);
		});

		it('sagt auch neuen Leuten, dass niemand hinsieht', async () => {
			const r = room();
			const [anna, ben] = ['anna', 'ben'].map((name) => r.join(name));
			await anna.call.join('runde');
			await settle();
			ben.call.watch(true);
			await ben.call.join('runde');
			await settle();
			await ben.call.show('camera');
			await settle();
			expect(encoding('ben user')).toEqual([expect.objectContaining({ active: false })]);
			anna.call.watch(true);
			await settle();
			expect(encoding('ben user')).toEqual([expect.objectContaining({ active: true })]);
		});

		it('wechselt die Kamera eines Handys', async () => {
			const { anna } = await three();
			await anna.call.show('camera');
			await settle();
			await anna.call.flip();
			await settle();
			expect(anna.call.getView()).toMatchObject({ camera: 'on', facing: 'environment' });
			expect(going(1)).toEqual(['anna environment', 'anna environment']);
			expect(anna.pictures.shots.camera[0].stop).toHaveBeenCalled();
		});

		it('zeigt nach einem Neustart des Servers weiter', async () => {
			const { r, anna, ben, eva } = await three();
			await anna.call.show('camera');
			await settle(5000);
			r.forget();
			for (const { call } of [eva, anna, ben]) {
				call.onEvent({ t: 'ready' });
				await settle();
			}
			await settle(3000);
			expect(anna.call.getView().camera).toBe('on');
			expect(seen(ben.call, 'camera')).toEqual(['anna']);
			expect(going(1)).toEqual(['anna user', 'anna user']);
		});

		it('erklärt eine gesperrte Kamera, aber nicht einen Abbruch beim Teilen', async () => {
			const { anna } = await three();
			anna.pictures.fail = Object.assign(new Error(), { name: 'NotAllowedError' });
			await anna.call.show('screen');
			expect(anna.call.getView()).toMatchObject({ screen: 'off', problem: null });
			await anna.call.show('camera');
			expect(anna.call.getView()).toMatchObject({ camera: 'off', problem: expect.stringContaining('Erlaube') });
		});

		it('lässt keine Kamera an, die niemand mehr will', async () => {
			const { anna, ben } = await three();
			let go = () => {};
			anna.pictures.wait = new Promise((done) => (go = done));
			const asking = anna.call.show('camera');
			anna.call.hide('camera');
			go();
			await asking;
			await settle();
			expect(anna.pictures.shots.camera[0].stop).toHaveBeenCalled();
			expect(anna.call.getView().camera).toBe('off');
			expect(seen(ben.call, 'camera')).toEqual([]);
			await anna.call.show('camera');
			await settle();
			anna.call.leave();
			expect(anna.pictures.shots.camera[1].stop).toHaveBeenCalled();
		});

		it('redet auch mit einer App, die noch keine Kamera kennt', async () => {
			FakePc.onlyVoice = true;
			const { anna, ben } = await three();
			await anna.call.show('camera');
			await settle();
			expect(links(ben.call)).toEqual({ anna: 'on', eva: 'on' });
			expect(anna.call.getView().camera).toBe('on');
		});
	});
});
