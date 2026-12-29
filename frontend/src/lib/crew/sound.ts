import { loudness } from './recorder';
// A file of its own, never inlined: the page may only run scripts from its own address, see lib/security/csp.ts
import tapUrl from './tap.worklet.js?url&no-inline';

/** Microphone and loudspeaker of a conversation. Everything the browser is needed for, call.ts and talk.ts decide. */

const MICROPHONE: MediaStreamConstraints = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };

export function createSound() {
	let microphone: MediaStream | null = null;
	let context: AudioContext | null = null;
	let meter: AnalyserNode | null = null;
	/** Everything from the microphone goes through here, also after it was replaced */
	let inlet: GainNode | null = null;
	let tap: AudioWorkletNode | null = null;
	let tapReady: Promise<void> | null = null;
	let voice: AudioBufferSourceNode | null = null;
	let samples = new Float32Array(0);
	let lock: WakeLockSentinel | null = null;
	let muted = false;
	let onLost: (lost: boolean) => void = () => {};
	let onTrack: (track: MediaStreamTrack) => void = () => {};
	const players = new Map<string, HTMLAudioElement>();

	/** Phones stop the microphone of a page once the screen is locked, so it should not lock by itself. */
	async function stayAwake() {
		if (!microphone || document.visibilityState !== 'visible') return;
		try {
			lock = (await navigator.wakeLock?.request('screen')) ?? null;
			if (!microphone) void lock?.release();
		} catch {
			// Low battery, or a browser that does not know it
		}
	}

	function listen(stream: MediaStream) {
		microphone = stream;
		for (const track of stream.getAudioTracks()) {
			track.enabled = !muted;
			watch(track);
		}
		if (context && inlet) context.createMediaStreamSource(stream).connect(inlet);
	}

	/** After a phone call or a locked screen the microphone may be gone for good, then it takes a new one. */
	async function renew() {
		if (!microphone || microphone.getAudioTracks().every((t) => t.readyState === 'live')) return;
		const stream = await navigator.mediaDevices.getUserMedia(MICROPHONE).catch(() => null);
		if (!stream) return;
		if (!microphone) {
			for (const track of stream.getTracks()) track.stop();
			return;
		}
		listen(stream);
		onLost(false);
		for (const track of stream.getAudioTracks()) onTrack(track);
	}

	function onVisibility() {
		if (document.visibilityState !== 'visible') return;
		void stayAwake();
		void renew();
		void context?.resume();
		for (const player of players.values()) void player.play().catch(() => {});
	}

	function watch(track: MediaStreamTrack) {
		track.onmute = () => onLost(true);
		track.onunmute = () => onLost(false);
		track.onended = () => onLost(true);
	}

	return {
		/** `lost` says whether the system holds the microphone back, `renewed` brings the one that replaces it. */
		async open(lost: (lost: boolean) => void, renewed: (track: MediaStreamTrack) => void) {
			if (!navigator.mediaDevices?.getUserMedia) throw new Error('no microphone here');
			const stream = await navigator.mediaDevices.getUserMedia(MICROPHONE);
			muted = false;
			onLost = lost;
			onTrack = renewed;
			// Only after the microphone: opening it changes the sample rate on iPhones
			context = new AudioContext();
			void context.resume();
			meter = context.createAnalyser();
			meter.fftSize = 1024;
			samples = new Float32Array(meter.fftSize);
			inlet = context.createGain();
			inlet.connect(meter);
			listen(stream);
			document.addEventListener('visibilitychange', onVisibility);
			void stayAwake();
		},

		stream: () => microphone,

		/** How loud it is at the microphone right now, 0 to 1 */
		level(): number {
			if (!meter) return 0;
			meter.getFloatTimeDomainData(samples);
			return loudness(samples);
		},

		/** Hands on what the microphone hears, null ends it. Gives back the samples per second. */
		async capture(onSamples: ((samples: Float32Array) => void) | null): Promise<number> {
			tap?.port.close();
			tap?.disconnect();
			if (tap) inlet?.disconnect(tap);
			tap = null;
			if (!onSamples) return 0;
			const current = context;
			if (!current || !inlet) throw new Error('no microphone');
			tapReady ??= (async () => {
				await current.audioWorklet.addModule(tapUrl);
			})();
			await tapReady;
			if (current !== context || !inlet) throw new Error('the conversation is over');
			tap = new AudioWorkletNode(current, 'crew-tap', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
			tap.port.onmessage = ({ data }) => onSamples(data as Float32Array);
			inlet.connect(tap);
			return current.sampleRate;
		},

		/** Plays what an agent says, until the end or until hush(). */
		async say(data: ArrayBuffer): Promise<void> {
			const current = context;
			if (!current) return;
			const buffer = await current.decodeAudioData(data);
			if (current !== context) return;
			const source = current.createBufferSource();
			source.buffer = buffer;
			source.connect(current.destination);
			voice = source;
			await new Promise<void>((done) => {
				source.onended = () => done();
				source.start();
			});
			if (voice === source) voice = null;
		},

		hush() {
			voice?.stop();
		},

		mute(next: boolean) {
			muted = next;
			for (const track of microphone?.getAudioTracks() ?? []) track.enabled = !muted;
		},

		play(id: string, stream: MediaStream) {
			const player = players.get(id) ?? new Audio();
			players.set(id, player);
			player.autoplay = true;
			player.srcObject = stream;
			void player.play().catch(() => {});
		},

		silence(id: string) {
			const player = players.get(id);
			if (!player) return;
			player.pause();
			player.srcObject = null;
			players.delete(id);
		},

		/** Two short notes, up for coming and down for going */
		chime(kind: 'joined' | 'left') {
			if (!context) return;
			const notes = kind === 'joined' ? [523, 784] : [587, 392];
			const start = context.currentTime + 0.02;
			notes.forEach((frequency, i) => {
				const tone = context!.createOscillator();
				const volume = context!.createGain();
				const at = start + i * 0.09;
				tone.frequency.value = frequency;
				volume.gain.setValueAtTime(0, at);
				volume.gain.linearRampToValueAtTime(0.06, at + 0.01);
				volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
				tone.connect(volume).connect(context!.destination);
				tone.start(at);
				tone.stop(at + 0.18);
			});
		},

		close() {
			document.removeEventListener('visibilitychange', onVisibility);
			for (const track of microphone?.getTracks() ?? []) {
				track.onmute = track.onunmute = track.onended = null;
				track.stop();
			}
			microphone = null;
			for (const id of [...players.keys()]) this.silence(id);
			void lock?.release().catch(() => {});
			lock = null;
			voice?.stop();
			tap?.port.close();
			tap = meter = inlet = null;
			tapReady = null;
			// The last chime still wants to be heard
			const old = context;
			context = null;
			setTimeout(() => void old?.close(), 400);
		}
	};
}

export type CallSound = ReturnType<typeof createSound>;
