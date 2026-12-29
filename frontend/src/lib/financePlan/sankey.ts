/**
 * Layout of a Sankey diagram with fixed columns: node height by amount, flows as bands that attach to their
 * node sorted by the position of the other end (so they cross little). Columns 0 and 1 keep the order
 * passed in, column 2 orders itself by the position of its sources. Pure geometry, drawing happens
 * in `components/financePlan/diagramme/Geldfluss.tsx`.
 */
export interface SankeyEingabe {
	knoten: { id: string; spalte: number }[];
	fluesse: { von: string; nach: string; wert: number }[];
}
export interface SankeyOptionen {
	hoehe: number;
	/** left edge of each column */
	x: number[];
	knotenBreite: number;
	luecke: number;
	/** minimum height of a node so that small amounts are visible too */
	minHoehe?: number;
}
export interface SankeyKnoten {
	id: string;
	spalte: number;
	wert: number;
	x: number;
	y: number;
	h: number;
}
export interface SankeyBand {
	von: string;
	nach: string;
	wert: number;
	/** top edge at start and end, thickness */
	y0: number;
	y1: number;
	dicke: number;
	/** path of the band (filled) */
	d: string;
}

/** `hoehe`: actually needed (minimum heights can go slightly beyond the requested one) */
export function sankey(e: SankeyEingabe, o: SankeyOptionen): { knoten: SankeyKnoten[]; baender: SankeyBand[]; hoehe: number } {
	const rein = new Map<string, number>(), raus = new Map<string, number>();
	for (const f of e.fluesse) {
		raus.set(f.von, (raus.get(f.von) ?? 0) + f.wert);
		rein.set(f.nach, (rein.get(f.nach) ?? 0) + f.wert);
	}
	const kn = e.knoten.map((k) => ({ ...k, wert: Math.max(rein.get(k.id) ?? 0, raus.get(k.id) ?? 0), x: o.x[k.spalte], y: 0, h: 0 }));
	const byId = new Map(kn.map((k) => [k.id, k]));
	const spalten = [...new Set(kn.map((k) => k.spalte))].sort((a, b) => a - b);
	const min = o.minHoehe ?? 2;
	// One scale for all columns: the fullest one determines it
	const k = Math.min(...spalten.map((s) => {
		const ks = kn.filter((x) => x.spalte === s);
		const summe = ks.reduce((t, x) => t + x.wert, 0);
		return summe > 0 ? (o.hoehe - (ks.length - 1) * o.luecke) / summe : Infinity;
	}));
	const legen = (s: number) => {
		const ks = kn.filter((x) => x.spalte === s);
		for (const x of ks) x.h = Math.max(min, x.wert * (isFinite(k) ? k : 0));
		const genutzt = ks.reduce((t, x) => t + x.h, 0) + (ks.length - 1) * o.luecke;
		let y = Math.max(0, (o.hoehe - genutzt) / 2);
		for (const x of ks) (x.y = y), (y += x.h + o.luecke);
	};
	for (const s of spalten) {
		// From column 2 on: order by the center of mass of the sources
		if (s >= 2) {
			const mitte = (x: { id: string }) => {
				const fs = e.fluesse.filter((f) => f.nach === x.id);
				const g = fs.reduce((t, f) => t + f.wert, 0);
				return g > 0 ? fs.reduce((t, f) => t + f.wert * (byId.get(f.von)!.y + byId.get(f.von)!.h / 2), 0) / g : Infinity;
			};
			const ks = kn.filter((x) => x.spalte === s);
			const m = new Map(ks.map((x) => [x.id, mitte(x)]));
			const rest = kn.filter((x) => x.spalte !== s);
			ks.sort((a, b) => m.get(a.id)! - m.get(b.id)!);
			kn.splice(0, kn.length, ...rest, ...ks);
		}
		legen(s);
	}
	// Bands: at the start by the position of the target, at the target by the position of the start
	const offenRaus = new Map(kn.map((x) => [x.id, x.y])), offenRein = new Map(kn.map((x) => [x.id, x.y]));
	const dicke = (w: number) => w * (isFinite(k) ? k : 0);
	const sortiert = [...e.fluesse].sort((a, b) => {
		const va = byId.get(a.von)!, vb = byId.get(b.von)!, na = byId.get(a.nach)!, nb = byId.get(b.nach)!;
		return va.y - vb.y || na.y - nb.y;
	});
	const start = new Map<string, number>();
	for (const f of [...sortiert].sort((a, b) => byId.get(a.nach)!.y - byId.get(b.nach)!.y)) {
		const y = offenRaus.get(f.von)!;
		start.set(`${f.von}→${f.nach}`, y);
		offenRaus.set(f.von, y + dicke(f.wert));
	}
	const baender: SankeyBand[] = [];
	for (const f of sortiert) {
		const y0 = start.get(`${f.von}→${f.nach}`)!, y1 = offenRein.get(f.nach)!;
		offenRein.set(f.nach, y1 + dicke(f.wert));
		const a = byId.get(f.von)!, b = byId.get(f.nach)!;
		const x0 = a.x + o.knotenBreite, x1 = b.x, xm = (x0 + x1) / 2, t = dicke(f.wert);
		const z = (v: number) => v.toFixed(1);
		baender.push({
			...f, y0, y1, dicke: t,
			d: `M${z(x0)},${z(y0)}C${z(xm)},${z(y0)} ${z(xm)},${z(y1)} ${z(x1)},${z(y1)}L${z(x1)},${z(y1 + t)}C${z(xm)},${z(y1 + t)} ${z(xm)},${z(y0 + t)} ${z(x0)},${z(y0 + t)}Z`,
		});
	}
	return { knoten: kn, baender, hoehe: Math.max(o.hoehe, ...kn.map((x) => x.y + x.h)) };
}
