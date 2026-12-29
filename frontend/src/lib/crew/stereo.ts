/**
 * Asks for stereo in one part of a description. Browsers agree on a single channel otherwise, which
 * is right for a voice and a pity for music. Both sides have to say it: one listens with two
 * channels, the other only then sends them.
 */
export function withStereo(sdp: string, part: number): string {
	let at = -1;
	return sdp
		.split(/(?=^m=)/m)
		.map((section) => {
			if (!section.startsWith('m=') || ++at !== part) return section;
			const opus = /^a=rtpmap:(\d+) opus\//im.exec(section)?.[1];
			if (!opus) return section;
			return section.replace(new RegExp(`^(a=fmtp:${opus} [^\\r\\n]*)`, 'm'), (line) => (/[ ;]stereo=/.test(line) ? line : `${line};stereo=1;sprop-stereo=1`));
		})
		.join('');
}
