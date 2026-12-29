import { plural, t } from '@lingui/core/macro';
import { ausgabenBlick, ausgabenSatz } from '$lib/financePlan/ausgaben';
import { eur, monthLong, monthShort, nowIdx } from '$lib/financePlan/format';
import { anzeigeName } from '$lib/financePlan/namen';
import { abHeute } from '$lib/financePlan/zeitraum';
import type { FpUi } from '../ui';

function rechnen(ui: FpUi) {
	const sim = ui.App.sim!, ni = nowIdx(), b = ausgabenBlick(sim, ni, ui.App.ausgabenJahr);
	const anfang = abHeute(sim, ni) !== ni;
	const jetzt = anfang ? plural(b.n, { one: 'erste # Monate', other: 'erste # Monate' }) : plural(b.n, { one: 'nächste # Monate', other: 'nächste # Monate' });
	return { b, dann: b.dann?.gleich ? null : b.dann, satz: ausgabenSatz(b, anfang), inflation: !!sim.iM, jetzt };
}

/* Overview: where the money goes. The next twelve months by category, next to it a later year for comparison,
   both as a monthly average and always in today's money. Calculation in $lib/financePlan/ausgaben. */
export function Ausgaben({ ui }: { ui: FpUi }) {
	const v = rechnen(ui);
	const { b, dann } = v;
	const breite = (x: number) => `${b.max > 0 ? (x / b.max) * 100 : 0}%`;
	return (
		<section className="block sa-ag" aria-labelledby="saAgKopf">
			<div className="block-head">
				<h2 id="saAgKopf">
					{t`Wohin das Geld geht`}
					{v.inflation && b.zeilen.length > 0 && (
						<>
							{' '}
							<span className="sa-hg">{t`in heutigem Geld`}</span>
						</>
					)}
				</h2>
				{b.zeilen.length > 0 && b.optionen.length > 1 && (
					<div className="segmented" role="group" aria-label={t`Vergleichen mit`}>
						{b.optionen.map((o) => (
							<button key={o.v} type="button" aria-pressed={b.dann?.jahr.v === o.v} onClick={() => ui.tun.zeige({ ausgabenJahr: o.v })}>
								{o.label}
							</button>
						))}
					</div>
				)}
			</div>
			{!b.zeilen.length ? (
				<p className="empty-note">{t`Sobald du Ausgaben einträgst, siehst du hier, in welche Bereiche dein Geld fließt.`}</p>
			) : (
				<>
					<p className="muted sa-satz">{v.satz}</p>
					<table className={`data sa-ag-tab ${dann ? '' : 'einzeln'}`}>
						<thead>
							<tr>
								<th>{t({ message: 'Bereich', context: 'of spending' })}</th>
								<td className="sa-ag-balken" />
								<th>
									{dann && <i className="sa-ag-jetzt" aria-hidden="true" />}
									{v.jetzt}
								</th>
								{dann && (
									<th title={t`${monthLong(dann.jahr.von)} bis ${monthLong(dann.jahr.von + 11)}`}>
										<i className="sa-ag-dann" aria-hidden="true" />
										{dann.jahr.label}
										<small>{t`ab ${monthShort(dann.jahr.von)}`}</small>
									</th>
								)}
							</tr>
						</thead>
						<tbody>
							{b.zeilen.map((z) => (
								<tr key={z.name}>
									<td>{anzeigeName(z.name)}</td>
									<td className="sa-ag-balken" aria-hidden="true">
										<i className="sa-ag-jetzt" style={{ width: breite(z.jetzt) }} />
										{dann && <i className="sa-ag-dann" style={{ width: breite(z.dann) }} />}
									</td>
									<td className={z.jetzt >= 0.5 ? 'strong' : 'faint'}>{z.jetzt >= 0.5 ? eur(z.jetzt) : '–'}</td>
									{dann && <td className={z.dann >= 0.5 ? '' : 'faint'}>{z.dann >= 0.5 ? eur(z.dann) : '–'}</td>}
								</tr>
							))}
						</tbody>
						<tfoot>
							<tr>
								<td>{t`Zusammen im Monat`}</td>
								<td className="sa-ag-balken" />
								<td>{eur(b.gesamt)}</td>
								{dann && <td>{eur(dann.gesamt)}</td>}
							</tr>
						</tfoot>
					</table>
				</>
			)}
		</section>
	);
}
