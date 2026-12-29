import { plural, t } from '@lingui/core/macro';
import { eur, nowIdx, yearOf } from '$lib/financePlan/format';
import { inSchritten, jahresSummen, type JahrBlock, type JahrZahlen } from '$lib/financePlan/jahre';
import type { FpUi } from '../ui';
import { mitFinger } from '../zeiger';
import { Zeichen } from '../Zeichen';
import { HeutigTag } from './HeutigTag';

const schritt = (b: JahrBlock) => Math.floor(b.von / 5);

function rechnen(ui: FpUi) {
	const { sim } = ui.anzeige()!, F = ui.fenster();
	const rows = sim.rows.slice(F.k0, F.k0 + F.n), jahre = jahresSummen(rows), bloecke = inSchritten(jahre);
	const offen = ui.App.jahreOffen ?? new Set([Math.floor(yearOf(nowIdx()) / 5)]);
	const klappbar = (bloecke ?? []).filter((b) => b.schnitt);
	return {
		jahre,
		bloecke,
		offen,
		alleOffen: klappbar.every((b) => offen.has(schritt(b))),
		spalten: {
			zins: rows.some((r) => r.zins >= 1),
			steuer: jahre.reduce((s, j) => s + j.steuer, 0) >= 1,
			depot: !!sim.sz.depot,
			schuld: rows.some((r) => r.schuld > 0.5),
		},
	};
}

type Spalten = ReturnType<typeof rechnen>['spalten'];

/* Overview: yearly summary at full width. Long periods are shown in expandable five-year steps
   ($lib/financePlan/jahre), the step with the current year is open. */
export function Jahre({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const v = rechnen(ui);
	const { zins, steuer, depot, schuld } = v.spalten;
	return (
		<section className="block">
			<div className="block-head">
				<h2>
					{t`Jahresübersicht`}
					<HeutigTag ui={ui} />
				</h2>
				{v.bloecke && (
					<button className="btn sm quiet" type="button" onClick={() => tun.bloeckeKlappen(v.alleOffen)}>
						{v.alleOffen ? t`Alle zuklappen` : t`Alle Jahre zeigen`}
					</button>
				)}
			</div>
			{v.bloecke && (
				<p className="muted sa-satz">
					{t`Je Schritt steht der Schnitt pro Jahr und das Kapital am Ende.`}{' '}
					{mitFinger() ? t`Tippe auf einen Schritt, um die einzelnen Jahre zu sehen.` : t`Klick auf einen Schritt, um die einzelnen Jahre zu sehen.`}
				</p>
			)}
			<div className="table-wrap">
				<table className="data">
					<thead>
						<tr>
							<th>{t`Jahr`}</th>
							<th>{t`Einnahmen`}</th>
							<th>{t`Ausgaben`}</th>
							<th>{t`Überschuss`}</th>
							{zins && <th>{t`Zinsen`}</th>}
							{steuer && <th title={t`Auf Zinsen und auf Gewinne beim Verkauf aus dem Depot`}>{t`Steuern`}</th>}
							{depot && <th title={t`Vom Sparkonto ins Depot, abzüglich dessen, was zurückging`}>{t`Ins Depot`}</th>}
							<th>{t`Kapital Ende`}</th>
							{depot && <th>{t`davon Depot`}</th>}
							{schuld && <th>{t`Restschuld`}</th>}
						</tr>
					</thead>
					<tbody>
						{v.bloecke
							? v.bloecke.flatMap((b) => {
									if (!b.schnitt) return [<JahrZeile key={b.von} o={b.jahre[0]} spalten={v.spalten} />];
									const s = schritt(b), offen = v.offen.has(s);
									return [
										<tr key={`schritt-${s}`} className="sa-jahr-block">
											<td>
												<button type="button" aria-expanded={offen} onClick={() => tun.blockKlappen(s)}>
													<Zeichen name="chev" />
													{b.von}–{b.bis}
												</button>
											</td>
											<Zahlen o={b.schnitt} spalten={v.spalten} />
										</tr>,
										...(offen ? b.jahre.map((o) => <JahrZeile key={o.y} o={o} im spalten={v.spalten} />) : []),
									];
								})
							: v.jahre.map((o) => <JahrZeile key={o.y} o={o} spalten={v.spalten} />)}
					</tbody>
				</table>
			</div>
		</section>
	);
}

/** A single year; `im`: inside an expanded step */
function JahrZeile({ o, im = false, spalten }: { o: { y: number; n: number } & JahrZahlen; im?: boolean; spalten: Spalten }) {
	return (
		<tr className={im ? 'sa-jahr-im' : ''}>
			<td>
				{o.y}
				{o.n < 12 && (
					<>
						{' '}
						<span className="faint">{plural(o.n, { one: '(# Monat)', other: '(# Monate)' })}</span>
					</>
				)}
			</td>
			<Zahlen o={o} spalten={spalten} />
		</tr>
	);
}

function Zahlen({ o, spalten }: { o: JahrZahlen; spalten: Spalten }) {
	return (
		<>
			<td>{eur(o.zu)}</td>
			<td>{o.ab >= 0.5 ? '−' + eur(o.ab) : eur(0)}</td>
			<td className={o.ue < 0 ? 'neg' : ''}>{eur(o.ue, { sign: true })}</td>
			{spalten.zins && <td>{eur(o.zins)}</td>}
			{spalten.steuer && <td className={o.steuer >= 0.5 ? '' : 'faint'}>{o.steuer >= 0.5 ? '−' + eur(o.steuer) : '–'}</td>}
			{spalten.depot && <td className={Math.abs(o.insDepot) >= 0.5 ? '' : 'faint'}>{Math.abs(o.insDepot) >= 0.5 ? eur(o.insDepot, { sign: true }) : '–'}</td>}
			<td className={`strong ${o.end < 0 ? 'balance-neg' : ''}`}>{eur(o.end)}</td>
			{spalten.depot && <td>{eur(o.depot)}</td>}
			{spalten.schuld && <td className={o.schuld > 0.5 ? '' : 'faint'}>{o.schuld > 0.5 ? '−' + eur(o.schuld) : '–'}</td>}
		</>
	);
}
