import { readFileSync } from 'node:fs';
import { BlobSource, EncodedPacketSink, Input, MP4, WEBM } from 'mediabunny';
import { describe, expect, it } from 'vitest';
import { joinRecordings } from './joinAudio';

/** Short recordings of a tone, made by the browsers themselves */
const recorded = (name: string) => new Blob([readFileSync(`${import.meta.dirname}/testAudio/${name}`)], { type: name.endsWith('webm') ? 'audio/webm;codecs=opus' : 'audio/mp4;codecs=mp4a.40.2' });

async function packetsOf(blob: Blob) {
	const track = (await new Input({ source: new BlobSource(blob), formats: [MP4, WEBM] }).getPrimaryAudioTrack())!;
	const packets = [];
	for await (const { timestamp, duration, data } of new EncodedPacketSink(track).packets()) packets.push({ timestamp, duration, data: String(data) });
	return packets;
}

describe('zwei Aufnahmen verbinden', () => {
	it.each(['chrome.m4a', 'chrome.webm'])('hängt %s an sich selbst, ohne den Ton anzufassen', async (name) => {
		const one = recorded(name);
		const single = await packetsOf(one);
		let joined = one;
		for (const count of [2, 3]) {
			joined = await joinRecordings(joined, one);
			expect(joined.type).toBe(one.type);
			const packets = await packetsOf(joined);
			expect(packets.map((p) => p.data)).toEqual(Array(count).fill(single.map((p) => p.data)).flat());
			// One after the other, without a gap and without going back
			for (const [i, packet] of packets.slice(1).entries()) expect(packet.timestamp - packets[i].timestamp - packets[i].duration).toBeCloseTo(0, 2);
		}
	});

	it('lehnt ab, was nicht zusammenpasst', async () => {
		await expect(joinRecordings(recorded('chrome.m4a'), recorded('chrome.webm'))).rejects.toThrow();
		await expect(joinRecordings(recorded('chrome.m4a'), recorded('chrome-44100.m4a'))).rejects.toThrow('two different kinds of sound');
		await expect(joinRecordings(recorded('chrome.m4a'), new Blob(['kein Ton'], { type: 'audio/mp4' }))).rejects.toThrow();
	});
});
