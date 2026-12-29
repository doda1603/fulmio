/* Guilloché rosettes as on banknotes: wave rings, shifted in opposite directions */

interface Ring {
	r: number;
	/** Amplitude and number of waves */
	a: number;
	n: number;
	lines: number;
	step: number;
	phase: number;
}

function ringe(size: number, baender: Ring[], punkte: number): string[] {
	const c = size / 2, pfade: string[] = [];
	for (const b of baender) {
		for (const richtung of [1, -1]) {
			for (let j = 0; j < b.lines; j++) {
				let d = '';
				for (let i = 0; i <= punkte; i++) {
					const t = (i / punkte) * Math.PI * 2, r = b.r + j * b.step + b.a * Math.sin(b.n * t + richtung * j * b.phase);
					d += (i ? 'L' : 'M') + (c + r * Math.cos(t)).toFixed(1) + ' ' + (c + r * Math.sin(t)).toFixed(1);
				}
				pfade.push(d + 'Z');
			}
		}
	}
	return pfade;
}

let gross: string[] | undefined, klein: string[] | undefined;
const grosseRinge = () => (gross ??= ringe(420, [{ r: 150, a: 13, n: 18, lines: 9, step: 3.2, phase: 0.42 }, { r: 86, a: 9, n: 12, lines: 7, step: 3, phase: 0.5 }], 220));
const kleineRinge = () => (klein ??= ringe(100, [{ r: 33, a: 5.5, n: 9, lines: 4, step: 2.6, phase: 0.55 }, { r: 14, a: 3, n: 6, lines: 3, step: 2.4, phase: 0.6 }], 120));

function Linien({ pfade, breite, deckung }: { pfade: string[]; breite: number; deckung: number }) {
	return (
		<g fill="none" stroke="currentColor" strokeWidth={breite} strokeOpacity={deckung}>
			{pfade.map((d, i) => (
				<path key={i} d={d} />
			))}
		</g>
	);
}

/** Behind the large number and the greeting */
export function Rosette() {
	return (
		<svg className="hero-rosette" viewBox="0 0 420 420" aria-hidden="true">
			<Linien pfade={grosseRinge()} breite={0.6} deckung={0.32} />
		</svg>
	);
}

/** The mark next to the wordmark */
export function Markenzeichen() {
	return (
		<svg viewBox="0 0 100 100" aria-hidden="true" style={{ color: 'var(--brass)' }}>
			<Linien pfade={kleineRinge()} breite={1.1} deckung={0.95} />
		</svg>
	);
}
