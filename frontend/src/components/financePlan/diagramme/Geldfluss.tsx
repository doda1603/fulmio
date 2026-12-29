import { t } from '@lingui/core/macro';
import { Fragment, useRef, useState, type PointerEvent } from 'react';
import { clamp, eur, eurC } from '$lib/financePlan/format';
import type { Geldfluss, GfArt, GfFluss } from '$lib/financePlan/geldfluss';
import { sankey } from '$lib/financePlan/sankey';
import { useAblesen, useErstmals } from '../diagramm';
import { TippZeile } from '../tipp';
import type { FpUi } from '../ui';
import { reduziert } from '../zeiger';
import { useGeometrie } from './achsen';

/** Width of a node, characters per name, lines in the tooltip */
const KB = 12, NAME = 24, ZEILEN = 6;

const FARBE: Record<Exclude<GfArt, 'kategorie'>, string> = {
	person: 'var(--in)',
	gemeinsam: 'var(--text-2)',
	erspart: 'var(--brass)',
	depotQuelle: 'var(--brass)',
	konto: 'var(--text-3)',
	privat: 'var(--text-3)',
	spar: 'var(--brass)',
	depot: 'var(--brass)',
	zahlung: 'var(--gap)',
	bleibt: 'var(--ok)',
};

type Geometrie = NonNullable<ReturnType<typeof geometrie>>;

const z = (v: number): string => v.toFixed(1);

function geometrie(g: Geldfluss | null, W: number) {
	if (!g) return null;
	const spalte = (s: number) => g.knoten.filter((k) => k.spalte === s);
	// Margins based on the longest labels left and right (about 7 px per character in 12.5 px bold)
	const textBreite = (s: number) => Math.max(0, ...spalte(s).map((k) => Math.min(NAME, k.name.length) * 7.2));
	const l = clamp(textBreite(0) + 18, 90, 200), r = clamp(textBreite(2) + 70, 120, 240);
	const x1 = Math.round((l + W - r - KB) / 2) - Math.round((W - l - r) * 0.08);
	const s = sankey(g, { hoehe: clamp(Math.max(...[0, 1, 2].map((i) => spalte(i).length)) * 46, 240, 560), x: [l, x1, W - r - KB], knotenBreite: KB, luecke: 12, minHoehe: 3 });

	// Categories by their position in the scenario colors, the second person like the reserves account
	const info = new Map(g.knoten.map((k) => [k.id, k])), kategorien = s.knoten.filter((k) => info.get(k.id)!.art === 'kategorie').map((k) => k.id);
	const farbe = (id: string): string => {
		const { art } = info.get(id)!;
		if (id === 'p2') return 'var(--rl)';
		return art === 'kategorie' ? `var(--s${(kategorien.indexOf(id) % 8) + 1})` : FARBE[art];
	};
	return {
		W,
		hoehe: s.hoehe,
		knoten: s.knoten.map((k) => ({ ...k, name: info.get(k.id)!.name, farbe: farbe(k.id) })),
		// Flows into the accounts in the color of the source, into the categories in the color of the category
		baender: s.baender.map((b) => ({
			...b,
			vonName: info.get(b.von)!.name,
			nachName: info.get(b.nach)!.name,
			farbe: farbe(info.get(b.nach)!.spalte === 2 ? b.nach : b.von),
			posten: g.fluesse.find((f) => f.von === b.von && f.nach === b.nach)?.posten ?? [],
		})),
	};
}

type Knoten = Geometrie['knoten'][number];
type Band = Geometrie['baender'][number];

/** On first appearance everything flows in from the left; after that the clip stays open, also at a new width */
function Ausschnitt({ W, hoehe }: { W: number; hoehe: number }) {
	const [anfang] = useState(W);
	const einfliessen = useErstmals('geldfluss') && !reduziert() && W === anfang;
	return (
		<defs>
			<clipPath id="gfWipe">
				<rect x="0" y="-10" height={hoehe + 20} width={einfliessen ? 0 : W}>
					{einfliessen && <animate attributeName="width" from="0" to={W} dur="1.2s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".2 .7 .2 1" />}
				</rect>
			</clipPath>
		</defs>
	);
}

function Beschriftung({ k }: { k: Knoten }) {
	const links = k.spalte === 0, x = z(links ? k.x - 8 : k.x + KB + 8), anker = links ? 'end' : 'start', mitte = k.y + k.h / 2;
	const name = k.name.length > NAME ? k.name.slice(0, NAME - 1) + '…' : k.name;
	if (k.h < 26)
		return (
			<text className="sa-gf-lbl" x={x} y={z(mitte + 4)} textAnchor={anker}>
				{name} <tspan className="sa-gf-wert">{eur(k.wert)}</tspan>
			</text>
		);
	return (
		<>
			<text className="sa-gf-lbl" x={x} y={z(mitte - 3)} textAnchor={anker}>
				{name}
			</text>
			<text className="sa-gf-wert" x={x} y={z(mitte + 11)} textAnchor={anker}>
				{eur(k.wert)}
			</text>
		</>
	);
}

/** The largest flows on one side of a node; the title is only shown if both sides exist */
function Seite({ titel, stroeme }: { titel: string | null; stroeme: { id: string; name: string; wert: number }[] }) {
	return (
		<>
			{titel && (
				<>
					<div className="tt-sep" />
					<div className="tt-ev faint">{titel}</div>
				</>
			)}
			{stroeme
				.toSorted((a, b) => b.wert - a.wert)
				.slice(0, ZEILEN)
				.map((s) => (
					<TippZeile key={s.id} label={s.name} wert={eurC(s.wert)} />
				))}
		</>
	);
}

function KnotenHinweis({ k, baender }: { k: Knoten; baender: Band[] }) {
	const rein = baender.filter((b) => b.nach === k.id), raus = baender.filter((b) => b.von === k.id);
	const beide = rein.length > 0 && raus.length > 0;
	return (
		<>
			<h4>{k.name}</h4>
			<TippZeile label={t`Im Monat`} wert={eurC(k.wert)} klasse="main" />
			<Seite titel={beide ? t`Woher` : null} stroeme={rein.map((b) => ({ id: b.von, name: b.vonName, wert: b.wert }))} />
			<Seite titel={beide ? t`Wohin` : null} stroeme={raus.map((b) => ({ id: b.nach, name: b.nachName, wert: b.wert }))} />
		</>
	);
}

function Posten({ posten }: { posten: GfFluss['posten'] }) {
	if (posten.length < 2) return null;
	return (
		<>
			<div className="tt-sep" />
			{posten.slice(0, ZEILEN).map((p) => (
				<TippZeile key={p.name} label={p.name} wert={eurC(p.betrag)} />
			))}
			{posten.length > ZEILEN && <div className="tt-ev faint">{t`und ${posten.length - ZEILEN} weitere`}</div>}
		</>
	);
}

function BandHinweis({ b }: { b: Band }) {
	return (
		<>
			<h4>
				{b.vonName} → {b.nachName}
			</h4>
			<TippZeile label={t`Im Monat`} wert={eurC(b.wert)} klasse="main" />
			<Posten posten={b.posten} />
		</>
	);
}

/** Sankey: the sources on the left, the accounts in the middle, categories and what becomes of the savings account on
    the right. Hovering or tapping highlights the path of a node or flow and states the amounts */
export function GeldflussDiagramm({ ui, label }: { ui: FpUi; label: string }) {
	const box = useRef<HTMLDivElement>(null);
	const g = useGeometrie(box, 600, geometrie, ui.geldfluss());
	// First the flows are read, then the nodes, each on its own instead of via a position in the box
	const { k: gewaehlt, zeige, weg } = useAblesen({
		kasten: box,
		n: g ? g.baender.length + g.knoten.length : 0,
		lesen(i) {
			const { baender, knoten } = g!;
			return { inhalt: i < baender.length ? <BandHinweis b={baender[i]} /> : <KnotenHinweis k={knoten[i - baender.length]} baender={baender} />, x: 0, y: 0 };
		},
	});
	if (!g) return <div className="chart" role="img" aria-label={label} ref={box} />;

	const { W, baender, knoten } = g, hoehe = z(g.hoehe + 4);
	const band = gewaehlt !== null && gewaehlt < baender.length ? baender[gewaehlt] : null;
	const knotenId = gewaehlt !== null && !band ? knoten[gewaehlt - baender.length].id : null;
	const bandAn = (b: Band) => b === band || b.von === knotenId || b.nach === knotenId;
	const an = new Set([knotenId, ...baender.filter(bandAn).flatMap((b) => [b.von, b.nach])]);
	const zeiger = (i: number) => {
		const zeigen = (ev: PointerEvent) => {
			ev.stopPropagation();
			zeige(i, ev.clientX, ev.clientY);
		};
		return { onPointerDown: zeigen, onPointerMove: zeigen };
	};
	const mausWeg = (ev: PointerEvent) => {
		if (ev.pointerType === 'mouse') weg();
	};
	return (
		<div className={`chart${gewaehlt === null ? '' : ' sa-gf-fokus'}`} role="img" aria-label={label} ref={box} onPointerDown={mausWeg} onPointerMove={mausWeg} onPointerLeave={mausWeg}>
			<svg width={W} height={hoehe} viewBox={`0 -2 ${W} ${hoehe}`}>
				<Ausschnitt W={W} hoehe={g.hoehe} />
				<g clipPath="url(#gfWipe)">
					{baender.map((b, i) => (
						<path key={`${b.von}→${b.nach}`} className={`sa-gf-band${bandAn(b) ? ' an' : ''}`} style={{ fill: b.farbe }} d={b.d} {...zeiger(i)} />
					))}
				</g>
				{knoten.map((k, i) => (
					<Fragment key={k.id}>
						<rect
							className={`sa-gf-knoten${an.has(k.id) ? ' an' : ''}`}
							x={z(k.x)}
							y={z(k.y)}
							width={KB}
							height={z(Math.max(2, k.h))}
							rx="2.5"
							style={{ fill: k.farbe }}
							{...zeiger(baender.length + i)}
						/>
						<Beschriftung k={k} />
					</Fragment>
				))}
			</svg>
		</div>
	);
}
