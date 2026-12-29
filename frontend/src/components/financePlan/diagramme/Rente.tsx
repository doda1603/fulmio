import { t } from '@lingui/core/macro';
import { useRef } from 'react';
import { clamp, eur, monthLong, nowIdx, sum } from '$lib/financePlan/format';
import { alterText } from '$lib/financePlan/meilensteine';
import type { RenteErgebnis, Sim } from '$lib/financePlan/simulate';
import { Diagramm, useAblesen, ZeitAchse } from '../diagramm';
import { TippZeile } from '../tipp';
import { szColor, type FpUi } from '../ui';
import { heuteStelle, HeuteLinie, hoehen, linienzug, Raster, useGeometrie } from './achsen';

const M = { t: 26, r: 18, b: 30, l: 66 };

type Geometrie = NonNullable<ReturnType<typeof geometrie>>;

function geometrie(ui: FpUi, W: number) {
	const { App } = ui, a = ui.anzeige(), R = ui.zeigRente(App.rente, App.sim!);
	if (!a || !R || R.leer) return null;
	const { sim } = a, start = sim.start, n = R.kE + 1;
	const schmal = W < 640, H = schmal ? 250 : 320, iw = W - M.l - M.r, ih = H - M.t - M.b;
	const X = (b: number) => M.l + ((b - start) / n) * iw;
	const kapital = [{ b: start, v: sim.startkapital }, ...sim.rows.slice(0, n).map((r, i) => ({ b: start + i + 1, v: r.saldo }))];
	const bedarf = Array.from({ length: Math.max(0, R.kE - R.kB + 1) }, (_, i) => ({ b: start + R.kB + i + 1, v: R.need[i] }));
	let lo = 0, hi = 0;
	for (const p of kapital) {
		lo = Math.min(lo, p.v);
		hi = Math.max(hi, p.v);
	}
	for (const p of bedarf) hi = Math.max(hi, p.v);
	if (hi === lo) hi = lo + 1000;
	return { W, H, iw, ih, start, n, X, kapital, bedarf, R, sim, h: hoehen(lo, hi + (hi - lo) * 0.04, schmal ? 4 : 5, M.t, ih), farbe: szColor(sim.sz) };
}

/** Amount needed at the start of the pension (in retirement: at the latest actual balance) and the month from which the money no longer suffices */
function Marken({ g: { R, X, h, start, sim } }: { g: Geometrie }) {
	const x = X(start + R.kU + 1), y = h.Y(R.bedarf);
	return (
		<>
			<rect className={`ms-diamond ${R.ok ? 'ok' : 'gap'}`} x={x - 5.5} y={y - 5.5} width="11" height="11" transform={`rotate(45 ${x} ${y})`} rx="1.5">
				<title>{R.istMi !== null ? t`Nötig ab dem Ist-Stand: ${eur(R.bedarf)}` : t`Nötig zum Rentenbeginn: ${eur(R.bedarf)}`}</title>
			</rect>
			{R.knapp !== null && (
				<circle className="knapp-dot" cx={X(start + R.knapp + 1).toFixed(1)} cy={h.Y(sim.rows[R.knapp].saldo).toFixed(1)} r="5">
					<title>{t`Ab ${monthLong(R.knappMi!)} reicht das Geld nicht mehr`}</title>
				</circle>
			)}
		</>
	);
}

function Bild({ g }: { g: Geometrie }) {
	const { iw, ih, start, n, X, h, farbe } = g;
	const punkte = (ps: { b: number; v: number }[]) => linienzug(ps.map((p) => [X(p.b), h.Y(p.v)]));
	const linie = punkte(g.kapital), xa = X(start + g.R.kS), xb = X(start + n), heute = nowIdx();
	return (
		<>
			<defs>
				<linearGradient id="reFill" x1="0" x2="0" y1="0" y2="1">
					<stop offset="0" style={{ stopColor: farbe, stopOpacity: 0.26 }} />
					<stop offset="1" style={{ stopColor: farbe, stopOpacity: 0 }} />
				</linearGradient>
			</defs>
			<rect className="rente-band" x={xa.toFixed(1)} y={M.t - 6} width={Math.max(0, xb - xa).toFixed(1)} height={ih + 6} rx="4" />
			<Raster hoehen={h} links={M.l} breite={iw} />
			<ZeitAchse start={start} n={n} x={X} y={g.H - 8} links={M.l} rechts={M.l + iw} />
			<text className="rente-band-label" x={(xa + 8).toFixed(1)} y={M.t + 9}>
				{t`Ruhestand`}
			</text>
			{heute >= start && heute < start + n && <HeuteLinie x={X(heuteStelle())} oben={M.t - 6} unten={M.t + ih} textY={M.t + ih - 6} />}
			<path d={`${linie}L${X(start + n)},${h.y0}L${X(start)},${h.y0}Z`} fill="url(#reFill)" />
			{g.bedarf.length > 1 && <path className="need-line" d={punkte(g.bedarf)} />}
			<path className="cap-line" style={{ stroke: farbe }} d={linie} />
			<Marken g={g} />
		</>
	);
}

/** `nominal`: the calculation with the amounts that actually flow, when `sim` is in today's money */
function Hinweis({ ui, k, sim, nominal, R }: { ui: FpUi; k: number; sim: Sim; nominal: Sim | null; R: RenteErgebnis }) {
	const r = sim.rows[k], alter = alterText(R.rp, r.mi, ui.personName);
	const rente = sum(r.items.filter((i) => i.auto && i.art === 'einnahme'), (i) => i.betrag);
	return (
		<>
			<h4>{t`Ende ${monthLong(r.mi)}`}</h4>
			{alter && (
				<>
					<div className="tt-ev faint">{t`Alter: ${alter}`}</div>
					<div className="tt-sep" />
				</>
			)}
			<TippZeile label={t`Kapital`} wert={eur(r.saldo)} klasse="main" />
			{k >= R.kB && <TippZeile label={t`Mindestens nötig`} wert={eur(R.need[k - R.kB])} />}
			<TippZeile label={t`Einnahmen`} wert={eur(r.zu)} />
			{rente >= 1 && <TippZeile label={t`davon Rente`} wert={eur(rente)} />}
			<TippZeile label={t`Ausgaben`} wert={r.ab ? `−${eur(r.ab)}` : eur(0)} />
			{r.zins >= 1 && <TippZeile label={t`Zinsen`} wert={eur(r.zins, { sign: true })} />}
			{r.steuer >= 1 && <TippZeile label={t`Steuern auf Zinsen und Gewinne`} wert={`−${eur(r.steuer)}`} />}
			{nominal ? <TippZeile label={t`Auf dem Konto steht dann`} wert={eur(nominal.rows[k].saldo)} /> : sim.iM !== 0 && <TippZeile label={t`Kapital in heutigem Geld`} wert={eur(r.real)} />}
		</>
	);
}

/** Capital until the end of life, in retirement along with the minimum required */
export function RenteDiagramm({ ui, label }: { ui: FpUi; label: string }) {
	const box = useRef<HTMLDivElement>(null);
	const g = useGeometrie(box, 240, geometrie, ui);
	const { k, kasten, flaeche } = useAblesen({
		kasten: box,
		n: g?.n ?? 0,
		index: (x) => clamp(Math.round(((x - M.l) / g!.iw) * g!.n) - 1, 0, g!.n - 1),
		lesen: (i) => ({
			inhalt: <Hinweis ui={ui} k={i} sim={g!.sim} nominal={ui.heutigAn() ? ui.App.sim : null} R={g!.R} />,
			x: g!.X(g!.start + i + 1),
			y: g!.h.Y(g!.sim.rows[i].saldo),
		}),
	});
	if (!g) return <Diagramm label={label} ref={box} />;
	const { W, H, iw, ih, X, h } = g, x = k === null ? null : X(g.start + k + 1);
	return (
		<Diagramm label={label} {...kasten}>
			<svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
				<Bild g={g} />
				{k !== null && x !== null && (
					<g>
						<line className="cross" x1={x} x2={x} y1={M.t - 6} y2={M.t + ih} />
						<circle className="hover-dot" cx={x} cy={h.Y(g.sim.rows[k].saldo)} r="5.5" style={{ fill: g.farbe }} />
					</g>
				)}
				<rect x={M.l} y={M.t - 10} width={iw} height={ih + 10} fill="transparent" {...flaeche} />
			</svg>
		</Diagramm>
	);
}
