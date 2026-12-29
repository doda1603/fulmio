/**
 * Finance plan: flags above the capital chart (goals and "heute"). Each one stands on a pole at its month and
 * flies to the right, at the right edge to the left. If two overlap, the later one moves one row down. No pole
 * goes through another flag. If there is not enough room, the name is left out (null), the marker in the chart stays.
 */
export interface Fahne {
	/** Position of the pole */
	x: number;
	/** Width of the label */
	w: number;
}
export interface Platz {
	/** Row, 0 is at the top */
	zeile: number;
	/** flies to the left */
	links: boolean;
	x0: number;
	x1: number;
}

/** Distance between two flags in a row and between a pole and another flag */
const LUFT = 4;

/** Assign places in order, the first ones have priority; at most `zeilen` on top of each other, all between `x0` and `x1` */
export function fahnen(liste: Fahne[], x0: number, x1: number, zeilen: number): (Platz | null)[] {
	const da: (Platz & { x: number })[] = [];
	return liste.map(({ x, w }) => {
		for (let zeile = 0; zeile < zeilen; zeile++) {
			for (const links of [false, true]) {
				const a = links ? x - w : x, b = links ? x : x + w;
				if (a < x0 || b > x1) continue;
				const frei = da.every((p) =>
					p.zeile === zeile ? b + LUFT <= p.x0 || a >= p.x1 + LUFT
					: p.zeile < zeile ? p.x <= a - LUFT || p.x >= b + LUFT || p.x === x // its pole past this flag
					: x <= p.x0 - LUFT || x >= p.x1 + LUFT || p.x === x); // one's own pole past its flag
				if (!frei) continue;
				const platz = { zeile, links, x0: a, x1: b };
				da.push({ ...platz, x });
				return platz;
			}
		}
		return null;
	});
}
