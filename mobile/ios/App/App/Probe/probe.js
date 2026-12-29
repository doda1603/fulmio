// Runs in the page before anything else and only counts: how many packets of sound a conversation of
// Crew sends and receives. Nothing of what is said, no names, no addresses. CallProbe.swift reads it.
(() => {
	const port = window.webkit?.messageHandlers?.probe;
	if (!port || !window.RTCPeerConnection) return;

	const peers = new Map(); // connection → what it had sent and received at the last look
	const microphones = new Set();
	const tell = (text) => port.postMessage({ note: text });

	const Native = window.RTCPeerConnection;
	window.RTCPeerConnection = class extends Native {
		constructor(...args) {
			super(...args);
			peers.set(this, { sent: 0, received: 0, energy: 0 });
			this.addEventListener('connectionstatechange', () => tell(`Verbindung: ${this.connectionState}`));
		}
	};

	const devices = window.MediaDevices?.prototype;
	const open = devices?.getUserMedia;
	if (open) {
		devices.getUserMedia = async function (constraints) {
			const stream = await open.call(this, constraints);
			for (const track of stream.getAudioTracks()) {
				microphones.add(track);
				track.addEventListener('mute', () => tell('iOS hält das Mikrofon an'));
				track.addEventListener('unmute', () => tell('Das Mikrofon läuft wieder'));
				track.addEventListener('ended', () => tell('Das Mikrofon ist beendet'));
			}
			return stream;
		};
	}

	document.addEventListener('visibilitychange', () => tell(document.hidden ? 'Seite verdeckt' : 'Seite sichtbar'));

	let last = Date.now();
	setInterval(async () => {
		const now = Date.now();
		const seconds = (now - last) / 1000;
		last = now;
		const beat = { seconds, peers: 0, sent: 0, received: 0, energy: 0, muted: false, off: false };
		for (const [peer, before] of peers) {
			if (peer.connectionState === 'closed') {
				peers.delete(peer);
				continue;
			}
			if (peer.connectionState !== 'connected') continue;
			const seen = { sent: 0, received: 0, energy: 0 };
			for (const entry of (await peer.getStats()).values()) {
				if (entry.kind !== 'audio') continue;
				if (entry.type === 'outbound-rtp') seen.sent += entry.packetsSent ?? 0;
				if (entry.type === 'inbound-rtp') seen.received += entry.packetsReceived ?? 0;
				if (entry.type === 'media-source') seen.energy += entry.totalAudioEnergy ?? 0;
			}
			beat.peers += 1;
			for (const key of ['sent', 'received', 'energy']) beat[key] += Math.max(0, seen[key] - before[key]);
			peers.set(peer, seen);
		}
		for (const track of microphones) if (track.readyState === 'ended') microphones.delete(track);
		beat.muted = microphones.size > 0 && [...microphones].every((track) => track.muted);
		beat.off = microphones.size > 0 && [...microphones].every((track) => !track.enabled);
		port.postMessage(beat);
	}, 1000);
})();
