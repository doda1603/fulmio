import { BlobSource, BufferTarget, EncodedAudioPacketSource, EncodedPacketSink, Input, MP4, Mp4OutputFormat, Output, WEBM, WebMOutputFormat } from 'mediabunny';

/**
 * Makes one recording of two. What the browser has encoded moves into the new file as it is, so
 * nothing gets worse however often somebody goes on. Loaded only when it is needed.
 */

async function open(blob: Blob) {
	const input = new Input({ source: new BlobSource(blob), formats: [MP4, WEBM] });
	const track = await input.getPrimaryAudioTrack();
	const config = await track?.getDecoderConfig();
	if (!track?.codec || !config) throw new Error('no sound in it');
	return { codec: track.codec, config, packets: new EncodedPacketSink(track).packets() };
}

const bytesOf = (data: AllowSharedBufferSource | undefined) => (!data ? '' : String(ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)));

/** Fails if they do not fit together: another microphone may work with another sample rate. */
export async function joinRecordings(first: Blob, second: Blob): Promise<Blob> {
	const [a, b] = [await open(first), await open(second)];
	const same = a.codec === b.codec && a.config.sampleRate === b.config.sampleRate && a.config.numberOfChannels === b.config.numberOfChannels;
	// For AAC it says how to read the packets. The one of Opus only differs in what does not matter here.
	if (!same || (a.codec === 'aac' && bytesOf(a.config.description) !== bytesOf(b.config.description))) throw new Error('two different kinds of sound');
	const target = new BufferTarget();
	const output = new Output({ format: first.type.includes('mp4') ? new Mp4OutputFormat() : new WebMOutputFormat(), target });
	const source = new EncodedAudioPacketSource(a.codec);
	output.addAudioTrack(source);
	await output.start();
	let end = 0;
	for (const part of [a, b]) {
		let shift: number | null = null;
		for await (const packet of part.packets) {
			// Recorders begin a moment before zero
			shift ??= end - packet.timestamp;
			const moved = packet.clone({ timestamp: packet.timestamp + shift });
			await source.add(moved, { decoderConfig: a.config });
			end = Math.max(end, moved.timestamp + moved.duration);
		}
	}
	await output.finalize();
	return new Blob([target.buffer!], { type: first.type });
}
