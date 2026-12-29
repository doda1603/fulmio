import { describe, expect, it } from 'vitest';
import { withStereo } from './stereo';

const audio = (pt = 111) => `m=audio 9 UDP/TLS/RTP/SAVPF ${pt} 63\r\na=rtpmap:${pt} opus/48000/2\r\na=fmtp:${pt} minptime=10;useinbandfec=1\r\na=rtpmap:63 red/48000/2\r\na=fmtp:63 ${pt}/${pt}\r\n`;
const video = 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\n';
const head = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n';

describe('Stereo', () => {
	it('verlangt es nur für den Ton eines geteilten Tabs', () => {
		const sdp = head + audio() + video + video + audio();
		const next = withStereo(sdp, 3);
		expect(next.match(/stereo=1;sprop-stereo=1/g)).toHaveLength(1);
		expect(next.indexOf(';stereo=1')).toBeGreaterThan(next.lastIndexOf('m=audio'));
		expect(next.replace(';stereo=1;sprop-stereo=1', '')).toBe(sdp);
		expect(withStereo(next, 3)).toBe(next);
	});

	it('findet die Nummer, die der Browser vergeben hat', () => {
		expect(withStereo(head + audio(109), 0)).toContain('a=fmtp:109 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1\r\n');
	});

	it('lässt alles andere, wie es ist', () => {
		for (const sdp of ['', 'pc1', head + audio(), head + video + video]) expect(withStereo(sdp, 1)).toBe(sdp);
	});
});
