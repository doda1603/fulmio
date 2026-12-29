import { plural, t } from '@lingui/core/macro';
import { eur, monthLong } from '$lib/financePlan/format';
import { abweichungen } from '$lib/financePlan/sollIst';
import { SollIstDiagramm } from '../diagramme/SollIst';
import type { FpUi } from '../ui';

function rechnen(ui: FpUi) {
	const si = ui.App.sollIst;
	if (!si || !si.letzter) return null;
	const l = si.letzter;
	const monat = monthLong(l.mi), abstand = eur(Math.abs(l.diff)), beginn = monthLong(si.start);
	// With an actual balance there is always an average
	const schnitt = eur(si.proMonat, { sign: true });
	let satz: string;
	if (Math.abs(l.diff) < 0.5) satz = t`Ende ${monat} lag das Konto genau auf dem Plan.`;
	else if (l.diff > 0) satz = t`Ende ${monat} lag das Konto ${abstand} über dem Plan, im Schnitt ${schnitt} pro Monat seit ${beginn}.`;
	else satz = t`Ende ${monat} lag das Konto ${abstand} unter dem Plan, im Schnitt ${schnitt} pro Monat seit ${beginn}.`;
	if (si.punkte.length > 1 && Math.abs(l.diffAbVorher) >= 0.5) {
		const seither = eur(Math.abs(l.diffAbVorher));
		satz += ' ' + (l.diffAbVorher > 0 ? t`Seit dem Ist-Stand davor kamen ${seither} mehr als geplant dazu.` : t`Seit dem Ist-Stand davor fehlen ${seither} gegenüber dem Plan.`);
	}
	const bild = abweichungen(si);
	return { satz, bild, zu: !!bild && (ui.App.zu.sollist ?? true), zeilen: si.punkte.slice(-8).reverse(), mehr: Math.max(0, si.punkte.length - 8) };
}

const farbe = (d: number) => (d < -0.5 ? 'neg' : d > 0.5 ? 'pos' : '');

/* Overview: planned vs. actual. For each actual balance a bar above or below the plan; the numbers behind it can
   be expanded. Calculation in $lib/financePlan/sollIst. */
export function SollIst({ ui }: { ui: FpUi }) {
	const v = rechnen(ui);
	if (!v) return null;
	return (
		<section className="block sa-si" aria-labelledby="saSiKopf">
			<div className="block-head">
				<h2 id="saSiKopf">{t`Plan und Wirklichkeit`}</h2>
				{v.bild && (
					<div className="legend">
						<span>
							<i className="bar" style={{ background: 'var(--ok)' }} />
							{t`mehr als geplant`}
						</span>
						<span>
							<i className="bar" style={{ background: 'var(--gap)' }} />
							{t`weniger als geplant`}
						</span>
					</div>
				)}
			</div>
			<p className="muted sa-satz">{v.satz} {t`Verglichen wird mit dem Plan, wie er jetzt ist, ohne Ist-Stände gerechnet.`}</p>
			{v.bild && (
				<>
					<SollIstDiagramm ui={ui} label={t`Abstand der Ist-Stände zum Plan von ${monthLong(v.bild.von)} bis ${monthLong(v.zeilen[0].mi)}. Mit den Pfeiltasten durch die Ist-Stände gehen.`} />{' '}
					<button className="btn sm quiet sa-mehr" type="button" onClick={() => ui.tun.klappen('sollist', !v.zu)} aria-expanded={!v.zu}>
						{v.zu ? t`Als Tabelle zeigen` : t`Tabelle ausblenden`}
					</button>{' '}
					{v.bild.aeltere > 0 && <span className="faint sa-si-alt">{t`Das Diagramm zeigt die letzten drei Jahre.`}</span>}
				</>
			)}{' '}
			{!v.zu && (
				<>
					<div className="table-wrap">
						<table className="data">
							<thead>
								<tr>
									<th>{t`Monat`}</th>
									<th>{t({ message: 'Ist', context: 'actual balance' })}</th>
									<th>{t`Plan`}</th>
									<th>{t`Abweichung`}</th>
									<th>{t`Seit dem Ist-Stand davor`}</th>
								</tr>
							</thead>
							<tbody>
								{v.zeilen.map((p) => (
									<tr key={p.mi}>
										<td>{monthLong(p.mi)}</td>
										<td className="strong">{eur(p.ist)}</td>
										<td>{eur(p.soll)}</td>
										<td className={farbe(p.diff)}>{eur(p.diff, { sign: true })}</td>
										<td className={farbe(p.diffAbVorher)}>
											{eur(p.diffAbVorher, { sign: true })} <span className="faint">{plural(p.monate, { one: 'in # Monat', other: 'in # Monaten' })}</span>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					{v.mehr > 0 && (
						<p className="faint" style={{ fontSize: '13px', marginTop: '8px' }}>
							{t`und ${plural(v.mehr, { one: '# ältere Ist-Stände', other: '# ältere Ist-Stände' })} unter „Monat für Monat“`}
						</p>
					)}
				</>
			)}
		</section>
	);
}
