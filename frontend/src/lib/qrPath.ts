import { encode } from 'uqr';

/** Light modules around the code. Scanners need them, the standard asks for four. */
export const QR_QUIET = 4;

/**
 * QR code as one SVG path, drawn on this device: an invitation link is a secret and has no business with a service that
 * draws pictures. Every run of dark modules in a row is one rectangle. `size` is the width in modules, with the margin.
 */
export function qrPath(text: string): { path: string; size: number } {
	const { data } = encode(text, { ecc: 'M', border: 0 });
	let path = '';
	data.forEach((row, y) => {
		for (let x = 0; x < row.length; x++) {
			if (!row[x]) continue;
			const from = x;
			while (row[x + 1]) x++;
			path += `M${from + QR_QUIET},${y + QR_QUIET}h${x - from + 1}v1h-${x - from + 1}z`;
		}
	});
	return { path, size: data.length + 2 * QR_QUIET };
}
