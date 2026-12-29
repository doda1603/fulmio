import { plural, t } from '@lingui/core/macro';
import { useEffect } from 'react';
import { eur, monthShort, nowIdx } from '$lib/financePlan/format';
import type { Sim } from '$lib/financePlan/simulate';
import { verlauf } from '$lib/financePlan/wirkung';
import { ZIEL_GRENZEN, zielSatz, type ZielErgebnis, type ZielHebel, type ZielOption } from '$lib/financePlan/ziel';
import { percent } from '$lib/i18n/format';
import { locale } from '$lib/i18n/language';
import { szColor, type FpUi } from '../ui';
import { useStand } from '../useStand';
import { Zeichen } from '../Zeichen';
import { mitAlter } from './renteText';

const zahl = (x: number) => x.toLocaleString(locale, { maximumFractionDigits: 1 });

function label(o: ZielOption, personName: FpUi['personName']): string {
	const wer = o.alter.map((a) => mitAlter(personName(a.w), a.alter)).join(', '), monat = monthShort(o.beginn);
	if (o.jahre === 0) return t`Wie geplant: ${wer}, ab ${monat}`;
	return plural(-o.jahre, { one: `# Jahr früher: ${wer}, ab ${monat}`, other: `# Jahre früher: ${wer}, ab ${monat}` });
}
function gross(h: ZielHebel): string {
	if (h.key === 'sparen') return `+${eur(h.wert!)}`;
	const wert = zahl(h.wert!);
	return h.key === 'ausgaben' ? `−${percent(wert)}` : plural(h.wert!, { one: `+${wert} Punkt`, other: `+${wert} Punkte` });
}
function grenze(e: ZielErgebnis, h: ZielHebel): string {
	if (h.key === 'ausgaben') return t`auch nicht mit ${ZIEL_GRENZEN.ausgaben} % weniger`;
	if (h.key === 'rendite') return t`auch nicht mit ${ZIEL_GRENZEN.rendite} Punkten mehr`;
	// No month left to save in: then the lever says so itself
	return e.beginn > Math.max(e.sim.start, nowIdx()) ? t`auch nicht mit ${eur(ZIEL_GRENZEN.sparen)} im Monat` : h.satz;
}

/** Mini chart: capital without the lever (dashed) and with it (solid), same scale, retirement shaded */
const SW = 200, SH = 54;
function spark(ohne: Sim, mit: Sim, beginn: number) {
	const a = verlauf(ohne), b = verlauf(mit), n = Math.max(a.length, b.length);
	let lo = 0, hi = 1;
	for (const v of [...a, ...b]) {
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	const x = (i: number) => (i / Math.max(1, n - 1)) * SW;
	const y = (v: number) => 2 + ((hi - v) / (hi - lo)) * (SH - 4);
	const pfad = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
	return { ohne: pfad(a), mit: pfad(b), null: y(0), ruhe: x(beginn - ohne.start + 1) };
}

/* Pension tab: "Vom Ziel aus rechnen". Choose a target (as planned or up to ten years earlier), below it for each lever
   what would be enough on its own: set aside more, spend less, more return, each with a mini chart (without dashed,
   with solid) and "Als Szenario anlegen". Calculation in $lib/financePlan/ziel, in the background,
   as long as the block is visible (ui.ziel). No CSS of its own: finanzplan.css. */
export function Ziel({ ui }: { ui: FpUi }) {
	const { tun, App } = ui;
	const stand = useStand(ui.ziel);
	useEffect(() => tun.zielPlanen(), [tun, App.sim]);
	const z = ui.zielWahl(stand.jahre);
	const e = stand.ergebnis;
	if (!z.optionen.length) return null;
	return (
		<section className="block sa-ziel" aria-labelledby="saZielKopf">
			<div className="block-head">
				<h2 id="saZielKopf">{t`Vom Ziel aus rechnen`}</h2>
				<label className="sa-ziel-wahl">
					<span>{t({ message: 'Ziel', context: 'when to retire' })}</span>
					<select className="input sm" value={String(z.jahre)} onChange={(ev) => tun.zielWaehlen(+ev.target.value)}>
						{z.optionen.map((o) => (
							<option key={o.jahre} value={String(o.jahre)}>
								{label(o, ui.personName)}
							</option>
						))}
					</select>
				</label>
			</div>
			{e ? <Ergebnis ui={ui} e={e} aktuell={e.jahre === z.jahre && !stand.rechnet} /> : <p className="empty-note">{t`Wird gerechnet …`}</p>}
		</section>
	);
}

function Ergebnis({ ui, e, aktuell }: { ui: FpUi; e: ZielErgebnis; aktuell: boolean }) {
	return (
		<div className={`sa-ziel-inhalt ${aktuell ? '' : 'rechnet'}`} aria-busy={!aktuell}>
			<p className="sa-ziel-satz">{zielSatz(e, ui.personName)}</p>
			{!e.reicht && (
				<>
					<div className="sa-ziel-karten">
						{e.hebel.map((h) => (
							<Hebel key={h.key} ui={ui} e={e} h={h} aktuell={aktuell} />
						))}
					</div>
					<p className="faint sa-ziel-fuss">{t`Jeder Weg für sich gerechnet, alles andere wie geplant. Wer zwei Wege verbindet, braucht von jedem weniger; das lässt sich im Überblick unter „Schnell durchspielen“ ausprobieren.`}</p>
				</>
			)}
		</div>
	);
}

/** What this route costs on its own, or that it is not enough on its own */
function Hebel({ ui, e, h, aktuell }: { ui: FpUi; e: ZielErgebnis; h: ZielHebel; aktuell: boolean }) {
	const bild = h.wert !== null && h.sim ? spark(e.sim, h.sim, e.beginn) : null;
	const farbe = szColor(ui.S());
	return (
		<div className={`sa-ziel-karte ${h.wert === null ? 'nicht' : ''}`}>
			<p className="stat-label">{h.titel}</p>
			{bild ? (
				<>
					<p className="stat-value">{gross(h)}</p>
					<p className="stat-sub">{h.satz}</p>{' '}
					<svg className="sa-ziel-spark" viewBox={`0 0 ${SW} ${SH}`} preserveAspectRatio="none" aria-hidden="true">
						<rect className="ruhe" x={bild.ruhe} y="0" width={Math.max(0, SW - bild.ruhe)} height={SH} />
						<line className="null" x1="0" x2={SW} y1={bild.null} y2={bild.null} />
						<path className="ohne" d={bild.ohne} />
						<path className="mit" style={{ stroke: farbe }} d={bild.mit} />
					</svg>{' '}
					<p className="sa-ziel-legende">
						<span>
							<i className="ohne" />
							{t`so wie jetzt`}
						</span>
						<span>
							<i style={{ background: farbe }} />
							{t({ message: 'damit', context: 'with this change' })}
						</span>
						<span>
							<i className="ruhe" />
							{t`Ruhestand`}
						</span>
					</p>{' '}
					<button className="btn sm" type="button" disabled={!aktuell} onClick={() => ui.tun.zielAlsSzenario(h.key)}>
						<Zeichen name="plus" size={14} /> {t`Als Szenario anlegen`}
					</button>
				</>
			) : (
				<>
					<p className="stat-value">{t`reicht allein nicht`}</p>
					<p className="stat-sub">{grenze(e, h)}</p>
				</>
			)}
		</div>
	);
}
