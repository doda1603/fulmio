import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkRelay } from './relayCheck';

const TURN = [{ urls: ['stun:x'] }, { urls: ['turn:x?transport=udp', 'turns:x:443'], username: 'u', credential: 'p' }];

/** Two ends that find each other after `delay`, or never. A ping takes `trip` in all. */
function pair({ delay, trip = 40, by = 'udp' }: { delay: number | null; trip?: number; by?: string }) {
	const made: { config: RTCConfiguration; closed: boolean }[] = [];
	const line = {
		readyState: 'connecting', onopen: null as null | (() => void), onmessage: null as null | ((e: object) => void),
		send(data: string) {
			setTimeout(() => line.onmessage?.({ data }), trip);
		}
	};
	const connect = (config: RTCConfiguration) => {
		const pc = {
			config, closed: false, localDescription: { type: 'offer', sdp: '' },
			createDataChannel: () => line, setLocalDescription: async () => {}, addIceCandidate: async () => {},
			async setRemoteDescription() {
				if (made.indexOf(pc) !== 0 || delay === null) return;
				setTimeout(() => {
					line.readyState = 'open';
					line.onopen?.();
				}, delay);
			},
			getStats: async () => new Map<string, object>([
				['p', { type: 'candidate-pair', nominated: true, state: 'succeeded', localCandidateId: 'l' }],
				['l', { type: 'local-candidate', candidateType: 'relay', relayProtocol: by }]
			]),
			close() {
				pc.closed = true;
			}
		};
		made.push(pc);
		return pc as unknown as RTCPeerConnection;
	};
	return { made, connect };
}

describe('Weg über Cloudflare', () => {
	beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
	afterEach(() => vi.useRealTimers());

	it('sagt, dass keiner eingerichtet ist, ohne etwas zu versuchen', async () => {
		const { made, connect } = pair({ delay: 0 });
		expect(await checkRelay([{ urls: 'stun:x' }], connect)).toEqual({ state: 'missing' });
		expect(made).toHaveLength(0);
	});

	it('misst den Weg bis Cloudflare und nennt, worüber er geht', async () => {
		const { made, connect } = pair({ delay: 300, trip: 40, by: 'tls' });
		const result = checkRelay(TURN, connect);
		await vi.advanceTimersByTimeAsync(3000);
		expect(await result).toEqual({ state: 'works', ping: 20, by: 'TLS' });
		expect(made.map((pc) => pc.config.iceTransportPolicy)).toEqual(['relay', 'relay']);
		expect(made.every((pc) => pc.closed)).toBe(true);
	});

	it('gibt nach zehn Sekunden auf und räumt auf', async () => {
		const { made, connect } = pair({ delay: null });
		const result = checkRelay(TURN, connect);
		await vi.advanceTimersByTimeAsync(10_100);
		expect(await result).toEqual({ state: 'blocked' });
		expect(made.every((pc) => pc.closed)).toBe(true);
	});
});
