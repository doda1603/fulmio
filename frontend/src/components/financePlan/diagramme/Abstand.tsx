import { t } from '@lingui/core/macro';
import { Fragment, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { axisEur, clamp, eur, monthLong, monthShort, nowIdx } from '$lib/financePlan/format';
import type { AbstandPunkt } from '$lib/financePlan/vergleich';
import { Diagramm, useAblesen, ZeitAchse } from '../diagramm';
import { TippZeile } from '../tipp';
import { szColor, type FpUi, type VergleichAnsicht } from '../ui';
import { HeuteLinie, hoehen, linienzug, Raster, useGeometrie } from './achsen';

/** Two scenarios with months in common */
export type Paarung = Extract<VergleichAnsicht, { leer: false }>;

const M = { t: 30, r: 16, b: 30, l: 66 };

type Geometrie = NonNullable<ReturnType<typeof geometrie>>;
type Marke = { mi: number; x: number; farbe: string; text: string | null; tx: number; anker: 'start' | 'middle' | 'end' };

const achsText = (v: number): string => (v > 0 ? '+' : '') + axisEur(v);
const kuerzen = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function geometrie({ ui, v }: { ui: FpUi; v: Paarung }, W: number) {
	const { n, von } = ui.fenster(), schmal = W < 640, H = schmal ? 210 : 250, iw = W - M.l - M.r, ih = H - M.t - M.b;
	const punkte = v.abstand.punkte, X = (b: number) => M.l + ((b - von) / n) * iw;
	let lo = 0, hi = 0;
	for (const p of punkte) {
		lo = Math.min(lo, p.d);
		hi = Math.max(hi, p.d);
	}
	if (hi - lo < 1) {
		lo = -1000;
		hi = 1000;
	}
	const rand = (hi - lo) * 0.06, h = hoehen(lo < 0 ? lo - rand : 0, hi > 0 ? hi + rand : 0, schmal ? 4 : 5, M.t, ih);
	// The balance before the first month belongs to the line, it can only be selected if there is nothing else
	const monate = punkte.filter((p) => p.mi >= von);
	return { W, H, iw, ih, n, von, X, h, punkte, monate: monate.length ? monate : punkte, marken: wechselMarken(v, X, W), farbeA: szColor(v.szA), farbeB: szColor(v.szB) };
}

/** Changes of the lead: where the line crosses zero. Those that have room next to the others are labeled */
function wechselMarken({ abstand, szA, szB }: Paarung, X: (b: number) => number, W: number): Marke[] {
	const marken: Marke[] = [], belegt: { von: number; bis: number }[] = [];
	for (const { mi, vorn } of abstand.wechsel) {
		const i = abstand.punkte.findIndex((p) => p.mi === mi), p = abstand.punkte[i], davor = abstand.punkte[i - 1], sz = vorn === 'b' ? szB : szA;
		const x = davor && davor.d !== p.d ? X(davor.mi + 1) + (X(mi + 1) - X(davor.mi + 1)) * clamp(davor.d / (davor.d - p.d), 0, 1) : X(mi + 1);
		const text = t`${monthShort(mi)}: ${kuerzen(sz.name, 16)} vorn`, b = text.length * 6.6 + 6;
		const anker = x + b / 2 > W - 4 ? 'end' : x - b / 2 < M.l ? 'start' : 'middle';
		const tx = anker === 'end' ? x + 6 : anker === 'start' ? x - 6 : x, ab = anker === 'end' ? tx - b : anker === 'start' ? tx : tx - b / 2;
		const frei = !belegt.some((q) => ab < q.bis && ab + b > q.von);
		if (frei) belegt.push({ von: ab, bis: ab + b });
		marken.push({ mi, x, farbe: szColor(sz), text: frei ? text : null, tx, anker });
	}
	return marken;
}

/** Who has more on this side of zero */
function Seite({ y, name, farbe }: { y: number; name: string; farbe: string }) {
	return (
		<g className="sa-cmp-wer">
			<circle cx={M.l + 12} cy={y - 4} r="4" style={{ fill: farbe }} />
			<text x={M.l + 22} y={y}>
				{t`${kuerzen(name, 24)} hat mehr`}
			</text>
		</g>
	);
}

function Wechsel({ marken, y0, unten }: { marken: Marke[]; y0: number; unten: number }) {
	return (
		<>
			{marken.map((m) => (
				<Fragment key={m.mi}>
					<line className="ms-stem" x1={m.x} x2={m.x} y1={M.t - 6} y2={unten} />
					{m.text && (
						<text className="sa-cmp-lbl" x={m.tx} y={M.t - 12} textAnchor={m.anker}>
							{m.text}
						</text>
					)}
				</Fragment>
			))}
			{marken.map((m) => (
				<circle key={m.mi} className="sa-cmp-wechsel" cx={m.x} cy={y0} r="5" style={{ stroke: m.farbe }} />
			))}
		</>
	);
}

/** `auf`: the area grows from zero */
function Bild({ v, g, auf }: { v: Paarung; g: Geometrie; auf: boolean }) {
	const { iw, ih, von, n, X, h, punkte, farbeA, farbeB } = g, { y0 } = h, unten = M.t + ih, heute = nowIdx();
	const x = (p: AbstandPunkt) => X(p.mi + 1), linie = linienzug(punkte.map((p) => [x(p), h.Y(p.d)]));
	const flaeche = `${linie}L${x(punkte[punkte.length - 1]).toFixed(1)},${y0.toFixed(1)}L${x(punkte[0]).toFixed(1)},${y0.toFixed(1)}Z`;
	return (
		<>
			<defs>
				<clipPath id="cmpOben">
					<rect x={M.l - 2} y={M.t - 30} width={iw + 4} height={Math.max(0, y0 - M.t + 30)} />
				</clipPath>
				<clipPath id="cmpUnten">
					<rect x={M.l - 2} y={y0} width={iw + 4} height={Math.max(0, unten - y0 + 4)} />
				</clipPath>
			</defs>
			<Raster hoehen={h} links={M.l} breite={iw} text={achsText} />
			<ZeitAchse start={von} n={n} x={X} y={g.H - 8} links={M.l} rechts={M.l + iw} />
			{heute >= von && heute < von + n && <HeuteLinie x={X(heute + 0.5)} oben={M.t - 6} unten={unten} textY={unten - 6} />}
			{/* Above zero B has more, below it A: area and line in the color of the one in the lead */}
			<g className={`sa-cmp-zeichnung${auf ? ' sa-cmp-auf' : ''}`} style={auf ? { transformOrigin: `0 ${y0}px` } : undefined}>
				<path className="sa-cmp-flaeche" clipPath="url(#cmpOben)" style={{ fill: farbeB }} d={flaeche} />
				<path className="sa-cmp-flaeche" clipPath="url(#cmpUnten)" style={{ fill: farbeA }} d={flaeche} />
				<path className="sa-cmp-linie" clipPath="url(#cmpOben)" style={{ stroke: farbeB }} d={linie} />
				<path className="sa-cmp-linie" clipPath="url(#cmpUnten)" style={{ stroke: farbeA }} d={linie} />
			</g>
			{y0 - M.t >= 30 && <Seite y={M.t + 12} name={v.szB.name} farbe={farbeB} />}
			{unten - y0 >= 30 && <Seite y={unten - 8} name={v.szA.name} farbe={farbeA} />}
			<Wechsel marken={g.marken} y0={y0} unten={unten} />
		</>
	);
}

function Stand({ name, farbe, wert }: { name: string; farbe: string; wert: number }) {
	return (
		<TippZeile
			label={
				<>
					<span className="sw" style={{ background: farbe }} />
					{name}
				</>
			}
			wert={eur(wert)}
		/>
	);
}

const gleichauf = (p: AbstandPunkt): boolean => Math.abs(p.d) < 1;

function Hinweis({ v, p }: { v: Paarung; p: AbstandPunkt }) {
	return (
		<>
			<h4>{t`Ende ${monthLong(p.mi)}`}</h4>
			<Stand name={v.szA.name} farbe={szColor(v.szA)} wert={p.a} />
			<Stand name={v.szB.name} farbe={szColor(v.szB)} wert={p.b} />
			<div className="tt-sep" />
			<div className="tt-ev sa-tt-kopf">{gleichauf(p) ? t`Gleichauf` : t`${p.d > 0 ? v.szB.name : v.szA.name} hat ${eur(Math.abs(p.d))} mehr`}</div>
		</>
	);
}

/** At the end of month `mi` */
function Senkrechte({ g, mi, klasse }: { g: Geometrie; mi: number; klasse: string }) {
	const x = g.X(mi + 1);
	return <line className={klasse} x1={x} x2={x} y1={M.t - 6} y2={M.t + g.ih} />;
}

/** Reading the gap. The bridge next to it also needs the month under the pointer, so whoever shows both holds it */
export function useAbstand(ui: FpUi, v: Paarung) {
	const box = useRef<HTMLDivElement>(null);
	const g = useGeometrie(box, 240, geometrie, { ui, v });
	const ablesen = useAblesen({
		kasten: box,
		n: g?.monate.length ?? 0,
		index(x) {
			const { iw, n, von, monate } = g!, mi = von + clamp(Math.round(((x - M.l) / iw) * n) - 1, 0, n - 1);
			return clamp(mi - monate[0].mi, 0, monate.length - 1);
		},
		lesen(i) {
			const { X, h, monate } = g!, p = monate[i];
			return { inhalt: <Hinweis v={v} p={p} />, x: X(p.mi + 1), y: h.Y(p.d) };
		},
	});
	return { g, ablesen, punkt: g && ablesen.k !== null ? g.monate[ablesen.k] : null };
}

/** Gap between B and A at every month end: area in the color of the one in the lead, changes of the lead marked. The
    bridge next to it follows the pointer; letting go (click, tap, Enter) pins the month there */
export function AbstandDiagramm({ ui, v, abstand: { g, ablesen, punkt }, auf, label }: { ui: FpUi; v: Paarung; abstand: ReturnType<typeof useAbstand>; auf: boolean; label: string }) {
	const { k, zeige, kasten, flaeche } = ablesen;

	function festhalten(clientX?: number, clientY?: number) {
		if (k === null || !punkt) return;
		flushSync(() => ui.tun.zeige({ vergleichMonat: punkt.mi === v.bis ? null : punkt.mi }));
		// With every new selection the reading disappears, here it should stay
		zeige(k, clientX, clientY);
	}
	function taste(ev: KeyboardEvent) {
		if (!g) return;
		if (ev.key === 'Home') zeige(0);
		else if (ev.key === 'End') zeige(g.monate.length - 1);
		else if (ev.key === 'Enter' || ev.key === ' ') festhalten();
		else return kasten.onKeyDown(ev);
		ev.preventDefault();
	}
	const loslassen = (ev: PointerEvent) => festhalten(ev.clientX, ev.clientY);
	return (
		<Diagramm label={label} {...kasten} onKeyDown={taste}>
			{g && (
				<svg width={g.W} height={g.H} viewBox={`0 0 ${g.W} ${g.H}`}>
					<Bild v={v} g={g} auf={auf} />
					{ui.App.vergleichMonat !== null && <Senkrechte g={g} mi={ui.brueckenMonat(v)} klasse="sa-cmp-pin" />}
					{punkt && (
						<g>
							<Senkrechte g={g} mi={punkt.mi} klasse="cross" />
							<circle className="hover-dot" cx={g.X(punkt.mi + 1)} cy={g.h.Y(punkt.d)} r="5.5" style={{ fill: gleichauf(punkt) ? 'var(--text-2)' : punkt.d > 0 ? g.farbeB : g.farbeA }} />
						</g>
					)}
					<rect x={M.l} y={M.t - 30} width={g.iw} height={g.ih + 30} fill="transparent" {...flaeche} onPointerUp={loslassen} />
				</svg>
			)}
		</Diagramm>
	);
}
