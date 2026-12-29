import { eur, monthLong } from '$lib/financePlan/format';
import { abweichungen } from '$lib/financePlan/sollIst';
import { SollIstDiagramm } from '../diagramme/SollIst';
import type { FpUi } from '../ui';

function rechnen(ui: FpUi) {
	const si = ui.App.sollIst;
	if (!si || !si.letzter) return null;
	const l = si.letzter;
	const richtung = (d: number) => (Math.abs(d) < 0.5 ? 'genau auf dem Plan' : `${eur(Math.abs(d))} ${d > 0 ? 'über' : 'unter'} dem Plan`);
	let satz = `Ende ${monthLong(l.mi)} lag das Konto ${richtung(l.diff)}`;
	if (si.proMonat !== null && Math.abs(l.diff) >= 0.5) satz += `, im Schnitt ${eur(si.proMonat, { sign: true })} pro Monat seit ${monthLong(si.start)}`;
	satz += '.';
	if (si.punkte.length > 1 && Math.abs(l.diffAbVorher) >= 0.5) {
		satz += ` Seit dem Ist-Stand davor ${l.diffAbVorher > 0 ? 'kamen' : 'fehlen'} ${eur(Math.abs(l.diffAbVorher))} ${l.diffAbVorher > 0 ? 'mehr als geplant dazu' : 'gegenüber dem Plan'}.`;
	}
	const bild = abweichungen(si);
	return { satz, bild, zu: !!bild && (ui.App.zu.sollist ?? true), zeilen: si.punkte.slice(-8).reverse(), mehr: Math.max(0, si.punkte.length - 8) };
}

const monate = (n: number) => (n === 1 ? '1 Monat' : `${n} Monaten`);
const farbe = (d: number) => (d < -0.5 ? 'neg' : d > 0.5 ? 'pos' : '');

/* Overview: planned vs. actual. For each actual balance a bar above or below the plan; the numbers behind it can
   be expanded. Calculation in $lib/financePlan/sollIst. */
export function SollIst({ ui }: { ui: FpUi }) {
	const v = rechnen(ui);
	if (!v) return null;
	return (
		<section className="block sa-si" aria-labelledby="saSiKopf">
			<div className="block-head">
				<h2 id="saSiKopf">Plan und Wirklichkeit</h2>
				{v.bild && (
					<div className="legend">
						<span>
							<i className="bar" style={{ background: 'var(--ok)' }} />
							mehr als geplant
						</span>
						<span>
							<i className="bar" style={{ background: 'var(--gap)' }} />
							weniger als geplant
						</span>
					</div>
				)}
			</div>
			<p className="muted sa-satz">{v.satz} Verglichen wird mit dem Plan, wie er jetzt ist, ohne Ist-Stände gerechnet.</p>
			{v.bild && (
				<>
					<SollIstDiagramm ui={ui} label={`Abstand der Ist-Stände zum Plan von ${monthLong(v.bild.von)} bis ${monthLong(v.zeilen[0].mi)}. Mit den Pfeiltasten durch die Ist-Stände gehen.`} />{' '}
					<button className="btn sm quiet sa-mehr" type="button" onClick={() => ui.tun.klappen('sollist', !v.zu)} aria-expanded={!v.zu}>
						{v.zu ? 'Als Tabelle zeigen' : 'Tabelle ausblenden'}
					</button>{' '}
					{v.bild.aeltere > 0 && <span className="faint sa-si-alt">Das Diagramm zeigt die letzten drei Jahre.</span>}
				</>
			)}{' '}
			{!v.zu && (
				<>
					<div className="table-wrap">
						<table className="data">
							<thead>
								<tr>
									<th>Monat</th>
									<th>Ist</th>
									<th>Plan</th>
									<th>Abweichung</th>
									<th>Seit dem Ist-Stand davor</th>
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
											{eur(p.diffAbVorher, { sign: true })} <span className="faint">in {monate(p.monate)}</span>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					{v.mehr > 0 && (
						<p className="faint" style={{ fontSize: '13px', marginTop: '8px' }}>
							und {v.mehr} ältere Ist-Stände unter „Monat für Monat“
						</p>
					)}
				</>
			)}
		</section>
	);
}
