import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useState, type CSSProperties } from 'react';
import { eur, monthLong, monthShort } from '$lib/financePlan/format';
import { bruecke, UEBRIGES, type Bruecke, type Schritt } from '$lib/financePlan/vergleich';
import { szColor, type FpUi } from '../ui';
import { eigene } from '../views/stile';
import type { Paarung } from './Abstand';

type Massstab = ReturnType<typeof massstab>;

/** Scale of the bars in percent: from A (0) through all intermediate balances to B */
function massstab({ schritte }: Bruecke) {
	const lo = Math.min(0, ...schritte.map((s) => s.bis)), hi = Math.max(0, ...schritte.map((s) => s.bis)), spanne = hi - lo;
	const pos = (v: number) => (spanne < 1 ? 50 : ((v - lo) / spanne) * 100);
	return {
		nullpunkt: `${pos(0).toFixed(2)}%`,
		balken: (von: number, bis: number): CSSProperties => ({
			left: `${Math.min(pos(von), pos(bis)).toFixed(2)}%`,
			width: `${Math.max(0.6, Math.abs(pos(bis) - pos(von))).toFixed(2)}%`,
		}),
	};
}

function Kopf({ ui, v, b }: { ui: FpUi; v: Paarung; b: Bruecke }) {
	const heutig = ui.heutigAn(), gesamt = v.mass === 'gesamt';
	const was = gesamt
		? heutig ? t({ message: 'Gesamtvermögen in heutigem Geld', context: 'within a sentence' }) : t({ message: 'Gesamtvermögen', context: 'within a sentence' })
		: heutig ? t({ message: 'Kapital in heutigem Geld', context: 'within a sentence' }) : t({ message: 'Kapital', context: 'within a sentence' });
	const wann = monthLong(b.mi), wer = b.diff > 0 ? v.szB.name : v.szA.name, wieViel = eur(Math.abs(b.diff));
	const fest = ui.App.vergleichMonat !== null && b.mi === ui.brueckenMonat(v);
	return (
		<div className="sa-br-kopf">
			<h3>{t`Woher der Unterschied kommt`}</h3>
			<p className="sa-br-satz">
				{Math.abs(b.diff) < 1 ? (
					t`Ende ${wann} haben beide gleich viel ${was}.`
				) : (
					<Trans>
						Ende {wann} hat <b>{wer}</b> <b>{wieViel}</b> mehr {was}.
					</Trans>
				)}
				{fest && (
					<>
						{' '}
						<button className="sa-link" type="button" onClick={() => ui.tun.zeige({ vergleichMonat: null })}>
							{t`Zurück zu ${monthShort(v.bis)}`}
						</button>
					</>
				)}
			</p>
		</div>
	);
}

function Name({ sz }: { sz: Paarung['szA'] }) {
	return (
		<span className="sa-br-name sa-br-sz">
			<i style={{ background: szColor(sz) }} />
			{sz.name}
		</span>
	);
}

/** `i`: position in the row, which determines when the bar grows */
function SchrittZeile({ s, i, weitere, m }: { s: Schritt; i: number; weitere: number; m: Massstab }) {
	return (
		<li className={`sa-br-zeile sa-br-schritt ${s.betrag > 0 ? 'plus' : 'minus'}`} style={eigene({ '--i': i })}>
			<span className="sa-br-name">
				{s.name === UEBRIGES && weitere ? t`Übriges (${weitere} weitere)` : s.name}
				{s.teile.length > 0 && <small>{s.teile.join(', ')}</small>}
			</span>
			<span className="sa-br-spur">
				<b className="sa-br-null" style={{ left: m.nullpunkt }} />
				<b className="sa-br-balken" style={m.balken(s.von, s.bis)} />
			</span>
			<span className="sa-br-wert">{eur(s.betrag, { sign: true })}</span>
		</li>
	);
}

function Liste({ v, b, auf }: { v: Paarung; b: Bruecke; auf: boolean }) {
	const m = massstab(b);
	return (
		<ol className={`sa-br-liste${auf ? ' sa-br-auf' : ''}`}>
			<li className="sa-br-zeile sa-br-start">
				<Name sz={v.szA} />
				<span className="sa-br-spur">
					<b className="sa-br-null" style={{ left: m.nullpunkt }} />
					<b className="sa-br-marke" style={{ left: m.nullpunkt, background: szColor(v.szA) }} />
				</span>
				<span className="sa-br-wert">{eur(b.a)}</span>
			</li>
			{b.schritte.map((s, i) => (
				<SchrittZeile key={i} s={s} i={i + 1} weitere={b.weitere} m={m} />
			))}
			<li className="sa-br-zeile sa-br-ende" style={eigene({ '--i': b.schritte.length + 1 })}>
				<Name sz={v.szB} />
				<span className="sa-br-spur">
					<b className="sa-br-null" style={{ left: m.nullpunkt }} />
					<b className="sa-br-balken" style={{ ...m.balken(0, b.diff), background: szColor(v.szB) }} />
				</span>
				<span className="sa-br-wert">
					{eur(b.b)}
					<small>{eur(b.diff, { sign: true })}</small>
				</span>
			</li>
		</ol>
	);
}

/** Where the difference comes from: a bridge from A to B at the end of month `mi`, one bar per cause that starts
    where the previous one ends. `auf`: the first time, the bars grow one after another */
export function BrueckeDiagramm({ ui, v, mi, auf }: { ui: FpUi; v: Paarung; mi: number; auf: boolean }) {
	const { App } = ui, b = bruecke(ui.zeigSim(App.sim!), ui.zeigSim(App.sims[v.szB.id]), mi, v.mass, ui.personName);
	// If the causes stay the same, bars and numbers glide into the new month, otherwise the list is rebuilt
	const ursachen = b ? b.schritte.map((s) => (s.name === UEBRIGES ? s.name + b.weitere : s.name)).join('\u0001') : '';
	const [erste, setErste] = useState<string | null>(ursachen);
	if (erste !== null && erste !== ursachen) setErste(null);
	return (
		<div className="sa-cmp-teil sa-br">
			{b && (
				<>
					<Kopf ui={ui} v={v} b={b} />
					{(b.schritte.length > 0 || Math.abs(b.diff) >= 1) && <Liste key={ursachen} v={v} b={b} auf={auf && erste === ursachen} />}
				</>
			)}
		</div>
	);
}
