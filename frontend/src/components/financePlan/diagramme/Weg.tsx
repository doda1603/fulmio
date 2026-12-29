import { t } from '@lingui/core/macro';
import { useRef } from 'react';
import { etappenWeg, type EtappenWeg } from '$lib/financePlan/etappenWeg';
import { clamp, eur, monthLong, monthShort, nowIdx } from '$lib/financePlan/format';
import type { EtappenErgebnis } from '$lib/financePlan/simulate';
import { Diagramm, textBreite, useAblesen, ZeitAchse } from '../diagramm';
import { TippZeile } from '../tipp';
import { szColor, type FpUi } from '../ui';
import { linienzug, useGeometrie } from './achsen';

/** Margins at top and bottom; left and right they depend on the labels */
const OBEN = 16, UNTEN = 26;

type Geometrie = NonNullable<ReturnType<typeof geometrie>>;

const z = (v: number): string => v.toFixed(1);

function geometrie({ ui, e }: { ui: FpUi; e: EtappenErgebnis }, W: number) {
	const sim = ui.App.sim!, heute = nowIdx(), w = etappenWeg(sim, e, heute);
	if (!w) return null;
	const H = W < 480 ? 128 : 148, P = w.punkte, start = P[0], prognose = P[P.length - 1], n = prognose.b - start.b;
	const anfang = [heute < sim.start ? t`zu Beginn` : t`heute`, eur(start.v)] as const;
	const breit = (...texte: string[]) => Math.ceil(Math.max(...texte.map(textBreite)));
	const l = breit(...anfang) + 14, r = breit(t`Prognose`, eur(prognose.v), eur(w.ziel)) + 26;
	const iw = W - l - r, ih = H - OBEN - UNTEN;
	const werte = P.map((p) => p.v), lo = Math.min(0, w.ziel, ...werte), hi = Math.max(1, w.ziel, ...werte);
	const X = (b: number) => l + ((b - start.b) / n) * iw, Y = (v: number) => OBEN + ih - ((v - lo) / (hi - lo)) * ih;
	return { W, H, l, iw, ih, w, P, start, prognose, n, anfang, X, Y, x1: X(prognose.b), ok: !!e.ok, farbe: szColor(ui.S()), da: zielDa(w, e.t, X, Y, l, X(prognose.b), OBEN + ih) };
}

/** Point from which the goal is reached early, and where its label fits: top left, otherwise bottom right */
function zielDa({ punkte, erreicht }: EtappenWeg, zielMonat: number, X: (b: number) => number, Y: (v: number) => number, links: number, rechts: number, boden: number) {
	const p = erreicht !== null && erreicht < zielMonat ? punkte.find((q) => q.b === erreicht + 1) : undefined;
	if (!p || erreicht === null) return null;
	const text = t`ab ${monthShort(erreicht)}`, b = textBreite(text), x = X(p.b), y = Y(p.v), yl = Math.max(11, y - 7);
	// If the line was above the goal there once before, the label would go right through it
	const frei = x - b - 8 > links + 4 && !punkte.some((q) => X(q.b) > x - b - 12 && X(q.b) < x && Y(q.v) < yl + 3);
	if (frei) return { x, y, text, lx: x - 8, ly: yl, anker: 'end' as const };
	return { x, y, text: x + b + 8 < rechts - 8 && y + 18 < boden ? text : null, lx: x + 6, ly: y + 16, anker: undefined };
}

/** Heights of the two labels on the right; they move apart if they would touch */
function zweiHoehen(y1: number, y2: number, oben: number, unten: number): [number, number] {
	const HOCH = 30;
	let ya = Math.min(y1, y2), yb = Math.max(y1, y2);
	if (yb - ya < HOCH) {
		const m = (ya + yb) / 2;
		ya = m - HOCH / 2;
		yb = m + HOCH / 2;
	}
	if (yb > unten) {
		yb = unten;
		ya = Math.min(ya, yb - HOCH);
	}
	if (ya < oben) {
		ya = oben;
		yb = Math.max(yb, ya + HOCH);
	}
	return [ya, yb];
}

function Beschriftung({ x, y, name, wert, anker }: { x: number; y: number; name: string; wert: string; anker: 'start' | 'end' }) {
	return (
		<>
			<text className="sa-pfad-name" x={z(x)} y={z(y - 3)} textAnchor={anker}>
				{name}
			</text>
			<text className="sa-pfad-wert" x={z(x)} y={z(y + 11)} textAnchor={anker}>
				{wert}
			</text>
		</>
	);
}

function Bild({ g }: { g: Geometrie }) {
	const { H, l, iw, w, P, start, prognose, X, Y, x1, da, farbe } = g;
	const linie = linienzug(P.map((p) => [X(p.b), Y(p.v)])), y0 = Y(0), yw = Y(prognose.v), yz = Y(w.ziel), urteil = g.ok ? 'ok' : 'gap';
	const oben = 13, unten = H - UNTEN - 4, [ya, yb] = zweiHoehen(yw, yz, oben, unten), wertOben = prognose.v >= w.ziel;
	return (
		<>
			<line className="zero-line" x1={l} x2={z(x1)} y1={z(y0)} y2={z(y0)} />
			<ZeitAchse start={start.b} n={g.n} x={X} y={H - 6} links={l} rechts={l + iw} />
			<path className="sa-pfad-flaeche" style={{ fill: farbe }} d={`${linie}L${z(x1)},${z(y0)}L${l},${z(y0)}Z`} />
			<line className="sa-pfad-ziel" x1={l} x2={z(x1)} y1={z(yz)} y2={z(yz)} />
			<path className="cap-line" style={{ stroke: farbe }} d={linie} />
			{Math.abs(yw - yz) > 3 && <line className={`sa-pfad-abstand ${urteil}`} x1={z(x1 + 11)} x2={z(x1 + 11)} y1={z(yw)} y2={z(yz)} />}
			{da && <circle className="sa-pfad-da" cx={z(da.x)} cy={z(da.y)} r="4.5" />}
			{da?.text && (
				<text className="sa-pfad-lbl" x={z(da.lx)} y={z(da.ly)} textAnchor={da.anker}>
					{da.text}
				</text>
			)}
			<circle style={{ fill: farbe }} className="hover-dot" cx={l} cy={z(Y(start.v))} r="4.5" />
			<circle style={{ fill: farbe }} className="hover-dot" cx={z(x1)} cy={z(yw)} r="4.5" />
			<rect className={`ms-diamond ${urteil}`} x={z(x1 - 4.5)} y={z(yz - 4.5)} width="9" height="9" transform={`rotate(45 ${z(x1)} ${z(yz)})`} rx="1" />
			<Beschriftung x={x1 + 20} y={wertOben ? ya : yb} name={t`Prognose`} wert={eur(prognose.v)} anker="start" />
			<Beschriftung x={x1 + 20} y={wertOben ? yb : ya} name={t`Ziel`} wert={eur(w.ziel)} anker="start" />
			<Beschriftung x={l - 10} y={clamp(Y(start.v), oben, unten)} name={g.anfang[0]} wert={g.anfang[1]} anker="end" />
		</>
	);
}

/** `danach`: goal for which the money goes out after this point */
function Hinweis({ p, ziel, danach }: { p: EtappenWeg['punkte'][number]; ziel: number; danach: string | null }) {
	const d = p.v - ziel;
	return (
		<>
			<h4>{t`Ende ${monthLong(p.b - 1)}`}</h4>
			<TippZeile label={t`Kapital`} wert={eur(p.v)} klasse="main" />
			<TippZeile label={t`Ziel`} wert={eur(ziel)} />
			<TippZeile label={d >= -0.5 ? t`darüber` : t`fehlt noch`} wert={eur(Math.abs(d))} />
			{danach !== null && (
				<>
					<div className="tt-sep" />
					<div className="tt-ev">{t`Danach gehen ${eur(ziel)} für „${danach}“ ab.`}</div>
				</>
			)}
		</>
	);
}

/** Goal: the way from today to the target. On the left the balance today, on the right forecast and target with the
    gap between them (buffer solid, shortfall dashed). Calculation in $lib/financePlan/etappenWeg */
export function WegDiagramm({ ui, e, label }: { ui: FpUi; e: EtappenErgebnis; label: string }) {
	const box = useRef<HTMLDivElement>(null);
	const g = useGeometrie(box, 240, geometrie, { ui, e });
	const { k, kasten, flaeche } = useAblesen({
		kasten: box,
		n: g?.P.length ?? 0,
		index: (x) => clamp(Math.round(((x - g!.l) / g!.iw) * g!.n), 0, g!.P.length - 1),
		lesen: (i) => ({
			inhalt: <Hinweis p={g!.P[i]} ziel={g!.w.ziel} danach={i === g!.P.length - 1 && e.e.entnahme ? e.e.name : null} />,
			x: g!.X(g!.P[i].b),
			y: OBEN + g!.ih / 2,
		}),
	});
	if (!g) return <Diagramm className="chart sa-pfad" label={label} ref={box} />;
	const { W, H, X, Y } = g, p = k === null ? null : g.P[k];
	return (
		<Diagramm className="chart sa-pfad" label={label} {...kasten}>
			<svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
				<Bild g={g} />
				{p && (
					<>
						<line className="cross" x1={X(p.b)} x2={X(p.b)} y1={OBEN} y2={OBEN + g.ih} />
						<circle className="hover-dot sa-pfad-punkt" cx={X(p.b)} cy={Y(p.v)} r="5" style={{ fill: g.farbe }} />
					</>
				)}
				<rect className="sa-pfad-hit" x={g.l - 6} y="0" width={z(g.iw + 12)} height={H - UNTEN} fill="transparent" {...flaeche} />
			</svg>
		</Diagramm>
	);
}
