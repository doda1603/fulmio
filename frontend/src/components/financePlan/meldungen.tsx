import { plural, t } from '@lingui/core/macro';
import { useEffect, useRef, type RefObject } from 'react';
import { aenderungZeile, aenderungenKurz, type Aenderung } from '$lib/financePlan/aenderungen';
import { clamp, eur, monthShort } from '$lib/financePlan/format';
import type { WirkungKarte as Karte } from '$lib/financePlan/sitzung';
import { Stand } from '$lib/financePlan/stand';
import { verlauf, type Ton } from '$lib/financePlan/wirkung';
import { szColor, useUi } from './ui';
import { useStand } from './useStand';
import { Zeichen } from './Zeichen';
import { reduziert } from './zeiger';

export interface MeldungAktion {
	label: string;
	fn: () => void;
}
interface Meldung {
	nr: number;
	text: string;
	aktion?: MeldungAktion;
}

export type Meldungen = ReturnType<typeof createMeldungen>;

/** Notices at the bottom: at most three messages, above them the card with the effect of the last change */
export function createMeldungen() {
	const stand = new Stand<{ meldungen: Meldung[]; karte: (Karte & { nr: number }) | null }>(() => ({ meldungen: [], karte: null }));
	let nr = 0;
	return {
		stand,
		melde(text: string, aktion?: MeldungAktion): void {
			stand.update({ meldungen: [...stand.state.meldungen, { nr: ++nr, text, aktion }].slice(-3) });
		},
		weg: (weg: number): void => stand.update({ meldungen: stand.state.meldungen.filter((m) => m.nr !== weg) }),
		/** A new change replaces the content of the card */
		zeigeWirkung: (karte: Karte): void => stand.update({ karte: { ...karte, nr: ++nr } }),
		karteWeg: (): void => stand.update({ karte: null }),
	};
}

export function MeldungenBox({ meldungen, unten }: { meldungen: Meldungen; unten: string | undefined }) {
	const { meldungen: liste, karte } = useStand(meldungen.stand);
	return (
		<div className="toast-wrap" id="toasts" aria-live="polite" style={{ bottom: unten }}>
			{karte && <WirkungKarte karte={karte} zu={meldungen.karteWeg} />}
			{liste.map((m) => (
				<Toast key={m.nr} m={m} zu={() => meldungen.weg(m.nr)} />
			))}
		</div>
	);
}

function Toast({ m, zu }: { m: Meldung; zu: () => void }) {
	const { text, aktion } = m;
	const schliessen = useRef(zu);
	useEffect(() => {
		// Long messages (merging with conflicts) stay up longer
		const timer = setTimeout(() => schliessen.current(), aktion ? clamp(text.length * 55, 7500, 12000) : clamp(text.length * 55, 4200, 10000));
		return () => clearTimeout(timer);
	}, [text, aktion]);
	return (
		<div className="toast">
			<span>{text}</span>
			{aktion && (
				<button
					type="button"
					onClick={() => {
						zu();
						aktion.fn();
					}}
				>
					{aktion.label}
				</button>
			)}
		</div>
	);
}

/* ───────── Effect of a change ─────────
   The curve before (dashed) and after on the same scale, the difference at the end of the plan and what
   has flipped as a result. The new line glides out of the old one. */

const SW = 120, SH = 44, RAND = 3;

function massstab(alt: number[], neu: number[]) {
	const n = Math.max(alt.length, neu.length);
	let lo = Math.min(...alt, ...neu), hi = Math.max(...alt, ...neu);
	if (hi - lo < 1) {
		hi += 500;
		lo -= 500;
	}
	const x = (i: number) => (RAND + (i / Math.max(1, n - 1)) * (SW - 2 * RAND)).toFixed(1);
	const y = (v: number) => (RAND + ((hi - v) / (hi - lo)) * (SH - 2 * RAND)).toFixed(1);
	return { y, null: lo < 0 && hi > 0, pfad: (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('') };
}

/** Lets the path glide from the old curve to the new one in 0.8 seconds */
function useGleiten(linie: RefObject<SVGPathElement | null>, alt: number[], neu: number[], pfad: (vs: number[]) => string, nr: number) {
	const los = useRef({ alt, neu, pfad });
	useEffect(() => {
		los.current = { alt, neu, pfad };
	});
	useEffect(() => {
		const { alt: von, neu: nach, pfad: d } = los.current, el = linie.current!;
		if (von.length !== nach.length || reduziert()) return;
		const t0 = performance.now();
		const schritt = (jetzt: number) => {
			const p = clamp((jetzt - t0) / 800, 0, 1), e = 1 - Math.pow(1 - p, 3);
			el.setAttribute('d', d(von.map((v, i) => v + (nach[i] - v) * e)));
			if (p < 1) raf = requestAnimationFrame(schritt);
		};
		el.setAttribute('d', d(von));
		let raf = requestAnimationFrame(schritt);
		return () => cancelAnimationFrame(raf);
	}, [linie, nr]);
}

function WirkungKarte({ karte, zu }: { karte: Karte & { nr: number }; zu: () => void }) {
	const { tun } = useUi();
	const { w, alt, neu, heutig, titel, rueckgaengig, nr } = karte;
	const linie = useRef<SVGPathElement>(null);
	const va = verlauf(alt), vb = verlauf(neu), m = massstab(va, vb);
	useGleiten(linie, va, vb, m.pfad, nr);

	// Goes away by itself, but not while someone is in it with the mouse or keyboard
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const halten = () => clearTimeout(timer.current);
	const gehen = (ms: number) => {
		halten();
		timer.current = setTimeout(zu, ms);
	};
	const start = useRef(() => gehen(w.saetze.length ? 11000 : 8000));
	useEffect(() => {
		start.current = () => gehen(w.saetze.length ? 11000 : 8000);
	});
	useEffect(() => {
		start.current();
		return () => clearTimeout(timer.current);
	}, [nr]);

	const ton = Math.abs(w.d) < 1 ? 'gleich' : w.d > 0 ? 'plus' : 'minus';
	return (
		<div className="sa-wk" role="status" onMouseEnter={halten} onFocus={halten} onMouseLeave={() => gehen(4000)}>
			{titel && <p className="sa-wk-titel">{titel}</p>}
			<div className="sa-wk-haupt">
				<svg className="sa-wk-spark" viewBox={`0 0 ${SW} ${SH}`} width={SW} height={SH} aria-hidden="true">
					{m.null && <line className="sa-wk-null" x1="0" x2={SW} y1={m.y(0)} y2={m.y(0)} />}
					<path className="sa-wk-vorher" d={m.pfad(va)} />
					<path className="sa-wk-nachher" ref={linie} style={{ stroke: szColor(neu.sz) }} d={m.pfad(vb)} />
				</svg>
				<div className="sa-wk-zahl">
					<b className={ton}>{ton === 'gleich' ? t`±0 €` : eur(w.d, { sign: true })}</b>
					<span>
						{heutig ? t`Kapital Ende ${monthShort(w.mi)}, in heutigem Geld` : t`Kapital Ende ${monthShort(w.mi)}`}
					</span>
					<small>{ton === 'gleich' ? eur(w.nachher) : t`${eur(w.nachher)} statt ${eur(w.vorher)}`}</small>
				</div>
				{rueckgaengig && (
					<div className="sa-wk-knoepfe">
						<button
							className="btn sm"
							type="button"
							onClick={() => {
								zu();
								tun.undo();
							}}
						>
							{t`Rückgängig`}
						</button>
					</div>
				)}
			</div>
			<button className="icon-btn sm sa-wk-zu" type="button" aria-label={t`Hinweis schließen`} onClick={zu}>
				<Zeichen name="x" />
			</button>
			{w.saetze.length > 0 && (
				<ul className="sa-wk-saetze">
					{w.saetze.map((x) => (
						<li key={x.text} className={x.ton}>
							<TonZeichen ton={x.ton} />
							<span>{x.text}</span>
						</li>
					))}
					{w.weitere > 0 && (
						<li className="neutral faint">
							<TonZeichen ton="neutral" />
							<span>{plural(w.weitere, { one: 'und eine weitere Änderung', other: 'und # weitere' })}</span>
						</li>
					)}
				</ul>
			)}
		</div>
	);
}
function TonZeichen({ ton }: { ton: Ton }) {
	if (ton === 'neutral') return <span className="sa-wk-punkt" aria-hidden="true" />;
	return <Zeichen name={ton === 'gut' ? 'ok' : 'warn'} />;
}

/* ───────── What has changed ───────── */

/** The first three changes as a sentence, and whether there are more */
export function aenderungenSatz(satz: string, liste: Aenderung[], nachsatz = ''): { text: string; mehr: boolean } {
	if (!liste.length) return { text: `${satz}.${nachsatz}`, mehr: false };
	const k = aenderungenKurz(liste, 3);
	const text = k.wo ? t`${satz} (in „${k.wo}“): ${k.text}.` : `${satz}: ${k.text}.`;
	return { text: text + nachsatz, mehr: k.mehr > 0 };
}

export function AenderungenDialog({ satz, liste, zu }: { satz: string; liste: Aenderung[]; zu: () => void }) {
	return (
		<>
			<div className="m-body">
				<h2>{t`Was sich geändert hat`}</h2>
				<p className="muted">{satz}</p>
				<ul style={{ margin: '12px 0 0', paddingLeft: 20, lineHeight: 1.55 }}>
					{liste.map((x, i) => (
						<li key={i}>{aenderungZeile(x)}</li>
					))}
				</ul>
			</div>
			<div className="m-foot">
				<button type="button" className="btn primary" onClick={zu}>
					{t`Fertig`}
				</button>
			</div>
		</>
	);
}
