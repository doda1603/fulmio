/** Tries the way over Cloudflare from this device, the only one a conversation may take. */

export type RelayResult =
	/** Nobody has set it up on the server */
	| { state: 'missing' }
	/** This network does not let it through */
	| { state: 'blocked' }
	/** `ping` is there and back between this device and Cloudflare */
	| { state: 'works'; ping: number; by: string };

const TIMEOUT_MS = 10_000;
const PINGS = 12;
const PAUSE_MS = 60;

const middle = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

export const usesRelay = (server: RTCIceServer) => [server.urls].flat().some((url) => /^turns?:/.test(url));

/**
 * Two connections of this device to itself, set up like those of a conversation. Every ping runs
 * to Cloudflare and back twice: once from each end.
 */
export async function checkRelay(servers: RTCIceServer[], connect = (config: RTCConfiguration) => new RTCPeerConnection(config)): Promise<RelayResult> {
	if (!servers.some(usesRelay)) return { state: 'missing' };
	const config: RTCConfiguration = { iceServers: servers, iceTransportPolicy: 'relay' };
	const far = connect(config);
	const near = connect(config);
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		far.onicecandidate = ({ candidate }) => candidate && void near.addIceCandidate(candidate).catch(() => {});
		near.onicecandidate = ({ candidate }) => candidate && void far.addIceCandidate(candidate).catch(() => {});
		near.ondatachannel = ({ channel }) => (channel.onmessage = ({ data }) => channel.send(data));
		const line = far.createDataChannel('ping', { ordered: false, maxRetransmits: 0 });
		const open = new Promise<boolean>((done) => {
			line.onopen = () => done(true);
			timer = setTimeout(() => done(false), TIMEOUT_MS);
		});
		await far.setLocalDescription();
		await near.setRemoteDescription(far.localDescription!);
		await near.setLocalDescription();
		await far.setRemoteDescription(near.localDescription!);
		if (!(await open)) return { state: 'blocked' };

		const times: number[] = [];
		line.onmessage = ({ data }) => times.push(performance.now() - Number(data));
		for (let i = 0; i < PINGS && line.readyState === 'open'; i++) {
			line.send(String(performance.now()));
			await new Promise((done) => setTimeout(done, PAUSE_MS));
		}
		await new Promise((done) => setTimeout(done, 400));
		if (times.length === 0) return { state: 'blocked' };
		let by = 'UDP';
		for (const entry of (await far.getStats()).values()) {
			if (entry.type === 'local-candidate' && entry.candidateType === 'relay' && entry.relayProtocol) by = String(entry.relayProtocol).toUpperCase();
			// The one in use has the last word
			if (entry.type === 'candidate-pair' && entry.nominated && entry.state === 'succeeded') {
				const used = (await far.getStats()).get(entry.localCandidateId);
				if (used?.relayProtocol) {
					by = String(used.relayProtocol).toUpperCase();
					break;
				}
			}
		}
		return { state: 'works', ping: middle(times) / 2, by };
	} finally {
		clearTimeout(timer);
		far.close();
		near.close();
	}
}
