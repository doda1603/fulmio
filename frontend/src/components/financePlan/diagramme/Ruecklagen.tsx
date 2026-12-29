import { t } from '@lingui/core/macro';
import { useRef } from 'react';
import { clamp, eur, monthLong, nowIdx, yearOf } from '$lib/financePlan/format';
import { buchungArt, type Buchung } from '$lib/financePlan/model';
import { Diagramm, useAblesen, ZeitAchse } from '../diagramm';
import { TippZeile } from '../tipp';
import type { FpUi } from '../ui';
import { heuteStelle, HeuteLinie, hoehen, linienzug, Raster, useGeometrie } from './achsen';

const M = { t: 14, r: 14, b: 30, l: 66 };
const MAX_BUCHUNGEN = 5;

type Geometrie = NonNullable<ReturnType<typeof geometrie>>;

/** Up to the end of the selected year, at least to the end of the current one */
function geometrie(ui: FpUi, W: number) {
	const R = ui.App.rl;
	if (!R) return null;
	const { y: jahr } = ui.rlJahrAuswahl(), start = R.first;
	const n = Math.max(1, Math.min(R.last, Math.max(jahr, yearOf(nowIdx())) * 12 + 11) - start + 1);
	const schmal = W < 640, H = schmal ? 210 : 250, iw = W - M.l - M.r, ih = H - M.t - M.b;
	const stand = Array.from(R.total.subarray(0, n)), lo = Math.min(0, ...stand), hi0 = Math.max(0, ...stand), hi = hi0 === lo ? lo + 1000 : hi0;
	return {
		W,
		H,
		iw,
		ih,
		R,
		jahr,
		start,
		n,
		/** Balance at every month boundary, 0 before the first month */
		punkte: [0, ...stand].map((v, i) => ({ b: start + i, v })),
		X: (b: number) => M.l + ((b - start) / n) * iw,
		h: hoehen(lo, hi + (hi - lo) * 0.04, schmal ? 4 : 5, M.t, ih),
	};
}

function Bild({ g }: { g: Geometrie }) {
	const { iw, ih, R, jahr, start, n, X, h } = g, heute = nowIdx();
	const von = Math.max(start, jahr * 12), bis = Math.min(start + n, jahr * 12 + 12);
	const linie = (ps: Geometrie['punkte']) => linienzug(ps.map((p) => [X(p.b), h.Y(p.v)]));
	const bisher = g.punkte.filter((p) => p.b <= heute + 1), geplant = g.punkte.filter((p) => p.b >= heute + 1);
	return (
		<>
			<defs>
				<linearGradient id="rlFill" x1="0" x2="0" y1="0" y2="1">
					<stop offset="0" style={{ stopColor: 'var(--rl)', stopOpacity: 0.28 }} />
					<stop offset="1" style={{ stopColor: 'var(--rl)', stopOpacity: 0 }} />
				</linearGradient>
			</defs>
			{bis > von && <rect className="rl-band" x={X(von).toFixed(1)} y={M.t} width={(X(bis) - X(von)).toFixed(1)} height={ih} rx="4" />}
			<Raster hoehen={h} links={M.l} breite={iw} />
			<ZeitAchse start={start} n={n} x={X} y={g.H - 8} links={M.l} rechts={M.l + iw} />
			{heute >= start && heute < start + n && <HeuteLinie x={X(heuteStelle())} oben={M.t - 4} unten={M.t + ih} textY={M.t + 10} />}
			{bisher.length > 1 && (
				<>
					<path d={`${linie(bisher)}L${X(bisher[bisher.length - 1].b)},${h.y0}L${X(start)},${h.y0}Z`} fill="url(#rlFill)" />
					<path className="rl-line" d={linie(bisher)} />
				</>
			)}
			{geplant.length > 1 && <path className="rl-line plan" d={linie(geplant)} />}
			{g.punkte.map((p, i) => i > 0 && R.aus[i - 1] >= 0.5 && <circle key={p.b} className="rl-dot" cx={X(p.b).toFixed(1)} cy={h.Y(p.v).toFixed(1)} r="3.5" />)}
		</>
	);
}

function BuchungZeile({ b, topfName }: { b: Buchung; topfName: (id: string) => string }) {
	const { wort, vorzeichen, wer } = {
		ausgabe: { wort: t`Ausgabe`, vorzeichen: '−', wer: topfName(b.von) },
		einzahlung: { wort: t`Einzahlung`, vorzeichen: '+', wer: topfName(b.nach) },
		umbuchung: { wort: t`Umbuchung`, vorzeichen: '', wer: `${topfName(b.von)} → ${topfName(b.nach)}` },
	}[buchungArt(b)];
	return (
		<div className="tt-ev">
			{b.text || wort}: {vorzeichen}
			{eur(b.betrag)} <span className="faint">({wer})</span>
		</div>
	);
}

function Hinweis({ ui, k }: { ui: FpUi; k: number }) {
	const R = ui.App.rl!, mi = R.first + k, ein = R.rate[k] + R.ein[k], buchungen = R.proMonat.get(k) ?? [];
	return (
		<>
			<h4>{t`Ende ${monthLong(mi)}`}</h4>
			<TippZeile label={t`Rücklagenkonto`} wert={eur(R.total[k])} klasse="main" />
			{ein >= 0.5 && <TippZeile label={t`Einzahlungen`} wert={eur(ein, { sign: true })} />}
			{R.aus[k] >= 0.5 && <TippZeile label={t`Ausgaben`} wert={`−${eur(R.aus[k])}`} />}
			{Math.abs(R.spar[k]) >= 0.5 && <TippZeile label={t`Mit dem Sparkonto`} wert={eur(-R.spar[k], { sign: true })} />}
			{buchungen.length > 0 && <div className="tt-sep" />}
			{buchungen.slice(0, MAX_BUCHUNGEN).map((b) => (
				<BuchungZeile key={b.id} b={b} topfName={ui.topfName} />
			))}
			{buchungen.length > MAX_BUCHUNGEN && <div className="tt-ev faint">{t`und ${buchungen.length - MAX_BUCHUNGEN} weitere`}</div>}
			{mi > nowIdx() && (
				<>
					<div className="tt-sep" />
					<div className="tt-ev faint">{t`Plan: Daueraufträge und eingetragene Buchungen`}</div>
				</>
			)}
		</>
	);
}

/** Balance of the reserves account: solid up to now, planned dashed, dots at months with expenses */
export function RuecklagenDiagramm({ ui, label }: { ui: FpUi; label: string }) {
	const box = useRef<HTMLDivElement>(null);
	const g = useGeometrie(box, 240, geometrie, ui);
	const { k, kasten, flaeche } = useAblesen({
		kasten: box,
		n: g?.n ?? 0,
		index: (x) => clamp(Math.round(((x - M.l) / g!.iw) * g!.n) - 1, 0, g!.n - 1),
		lesen: (i) => ({ inhalt: <Hinweis ui={ui} k={i} />, x: g!.X(g!.start + i + 1), y: g!.h.Y(g!.R.total[i]) }),
	});
	if (!g) return <Diagramm label={label} ref={box} />;
	const { W, H, iw, ih, X, h } = g, x = k === null ? null : X(g.start + k + 1);
	return (
		<Diagramm label={label} {...kasten}>
			<svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
				<Bild g={g} />
				{k !== null && x !== null && (
					<g>
						<line className="cross" x1={x} x2={x} y1={M.t - 4} y2={M.t + ih} />
						<circle className="hover-dot" cx={x} cy={h.Y(g.R.total[k])} r="5" style={{ fill: 'var(--rl)' }} />
					</g>
				)}
				<rect x={M.l} y={M.t - 10} width={iw} height={ih + 10} fill="transparent" {...flaeche} />
			</svg>
		</Diagramm>
	);
}
