// Chart helpers of the dashboard cards.

export interface Point {
	x: number;
	y: number;
}

/**
 * Smooth line through all points without overshooting (monotone cubic), so a
 * temperature curve never dips below its lowest value.
 */
export function smoothPath(points: readonly Point[]): string {
	const n = points.length;
	if (n === 0) return '';
	if (n === 1) return `M${points[0].x},${points[0].y}`;

	const slopes = points.slice(1).map((p, i) => (p.y - points[i].y) / (p.x - points[i].x || 1));
	const tangents = points.map((_, i) => {
		if (i === 0) return slopes[0];
		if (i === n - 1) return slopes[n - 2];
		const before = slopes[i - 1];
		const after = slopes[i];
		return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
	});

	let d = `M${points[0].x},${points[0].y}`;
	for (let i = 0; i < n - 1; i++) {
		const a = points[i];
		const b = points[i + 1];
		const third = (b.x - a.x) / 3;
		d += ` C${a.x + third},${a.y + third * tangents[i]} ${b.x - third},${b.y - third * tangents[i + 1]} ${b.x},${b.y}`;
	}
	return d;
}

/** Closes a line along the bottom edge for the filled area under it. */
export function areaPath(line: string, points: readonly Point[], bottom: number): string {
	if (points.length < 2) return '';
	return `${line} L${points[points.length - 1].x},${bottom} L${points[0].x},${bottom} Z`;
}

/** Maps values into a box. A flat series sits in the middle. */
export function scalePoints(values: readonly number[], width: number, height: number, padding = 0): Point[] {
	if (values.length === 0) return [];
	const min = Math.min(...values);
	const max = Math.max(...values);
	const range = max - min;
	const step = values.length > 1 ? width / (values.length - 1) : 0;
	return values.map((v, i) => ({
		x: i * step,
		y: range === 0 ? height / 2 : padding + (1 - (v - min) / range) * (height - 2 * padding)
	}));
}
