import { plural, t } from '@lingui/core/macro';
import { eur, monthShort, pctSatz } from '$lib/financePlan/format';
import { MAX_SZENARIEN } from '$lib/financePlan/model';
import { PROBE_REGLER, lang45Wert, mitGesetzlich, probeTeile } from '$lib/financePlan/probe';
import type { RenteFrueh } from '$lib/financePlan/simulate';
import { istLeer } from '$lib/financePlan/sitzung';
import { percent } from '$lib/i18n/format';
import { locale } from '$lib/i18n/language';
import type { FpUi, RenteStand } from '../ui';
import { useStand } from '../useStand';
import { Zeichen } from '../Zeichen';
import { HeutigTag } from './HeutigTag';
import { mitAlter } from './renteText';

const vz = (x: number) => (x > 0 ? '+' : '−') + Math.abs(x).toLocaleString(locale);
function punkte(x: number): string {
	const wert = vz(x);
	return plural(Math.abs(x), { one: `${wert} Punkt`, other: `${wert} Punkte` });
}

/** "reicht" with "12.000 € Puffer" below, or "reicht nicht" with "es fehlen 8.000 €" */
function urteil(R: RenteStand): { text: string; zusatz: string; ok: boolean } | null {
	if (!R || istLeer(R)) return null;
	return R.ok ? { text: t`reicht`, zusatz: t`${eur(R.puffer)} Puffer`, ok: true } : { text: t`reicht nicht`, zusatz: t`es fehlen ${eur(-R.puffer)}`, ok: false };
}
const frueh = (f: RenteFrueh | null | undefined) => (!f ? '–' : 'nie' in f ? t`nicht vor dem Lebensende` : monthShort(f.mi));

function rechnen(ui: FpUi, { werte: w, ergebnis: E }: FpUi['probe']['state']) {
	const { App } = ui, sim = App.sim!, sz = ui.S(), g = sz.grund;
	const rp = sim.rp;
	const teile = probeTeile(sz, w, ui.personName, rp);
	const infl = +g.inflation || 0;
	const wiePlan = t`wie geplant`;
	const renditen = [t`Sparkonto ${pctSatz((+g.rendite || 0) + w.rendite)}`];
	if (sz.depot) renditen.push(t`Depot ${pctSatz((+sz.depot.rendite || 0) + w.rendite)}`);
	if (sz.rente?.rendite !== null && sz.rente?.rendite !== undefined && rp) renditen.push(t`im Ruhestand ${pctSatz(sz.rente.rendite + w.rendite)}`);
	const regler = [
		{
			key: 'rendite' as const,
			titel: t`Rendite`,
			wert: w.rendite ? punkte(w.rendite) : wiePlan,
			hinweis: renditen.join(', '),
		},
		{
			key: 'inflation' as const,
			titel: t`Inflation`,
			wert: pctSatz(Math.max(0, infl + w.inflation)),
			hinweis: Math.max(0, infl + w.inflation) === infl ? wiePlan : t`geplant ${pctSatz(infl)}`,
		},
		{
			key: 'ausgaben' as const,
			titel: t`Ausgaben`,
			wert: w.ausgaben ? percent(vz(w.ausgaben)) : wiePlan,
			hinweis: t`alle aus der Planung, ohne Kreditraten`,
		},
		{
			key: 'einnahmen' as const,
			titel: t`Einnahmen`,
			wert: w.einnahmen ? percent(vz(w.einnahmen)) : wiePlan,
			hinweis: t`alle aus der Planung, ohne die Rente`,
		},
		...(rp
			? [{
					key: 'rente' as const,
					titel: t`Rentenbeginn`,
					wert: !w.rente ? wiePlan : w.rente > 0 ? plural(w.rente, { one: '# Jahr später', other: '# Jahre später' }) : plural(-w.rente, { one: '# Jahr früher', other: '# Jahre früher' }),
					hinweis: rp.pers.map((x) => mitAlter(ui.personName(x.w), Math.min(85, Math.max(40, x.alter + w.rente)))).join(', '),
				}]
			: []),
	].map((r) => ({ ...r, ...PROBE_REGLER[r.key], wert0: w[r.key] }));
	const lang45 = rp ? rp.pers.filter((x) => mitGesetzlich(sz, x.w - 1)).map((x) => ({ i: (x.w - 1) as 0 | 1, name: ui.personName(x.w), an: lang45Wert(sz, w, x.w - 1) })) : [];

	// Comparison: capital at the end of the chosen period as in the chart above, plus retirement
	const F = ui.fenster(), bis = F.bis - sim.start;
	const last = ui.zeigSim(sim).rows[bis];
	const pLast = E ? ui.zeigSim(E.sim).rows[Math.min(bis, E.sim.rows.length - 1)] : null;
	const diff = pLast ? pLast.saldo - last.saldo : 0;
	const plan = { urteil: urteil(ui.zeigRente(App.rente, sim)), frueh: frueh(App.rente && !istLeer(App.rente) ? App.rente.frueh : null) };
	const probe = E ? { urteil: urteil(ui.zeigRente(E.rente, E.sim)), frueh: frueh(E.frueh) } : null;
	const voll = App.data!.szenarien.length >= MAX_SZENARIEN;
	return { regler, lang45, teile, last, pLast, diff, plan, probe, voll };
}

/*
 * Overview: "Schnell durchspielen". Sliders for return, inflation, expenses, start of the pension and, per
 * person, 45 contribution years, next to it plan and what-if compared. Nothing is saved: values and
 * result live in `ui.probe`, so while dragging only what reads them redraws.
 */
export function Probe({ ui }: { ui: FpUi }) {
	const { offen } = useStand(ui.probe);
	return (
		<section className="block sa-probe-block" aria-labelledby="saProbeKopf">
			<div className="block-head">
				<h2 id="saProbeKopf">
					<button type="button" className="sa-probe-auf" onClick={ui.tun.probeKlappen} aria-expanded={offen} aria-controls="saProbe">
						{t`Schnell durchspielen`}
						<Zeichen name="chev" />
					</button>
				</h2>
				<p>{offen ? t`Probeweise, gespeichert wird nichts.` : t`Rendite, Inflation, Ausgaben, Einnahmen und Rentenbeginn probeweise ändern`}</p>
			</div>
			{offen && <Inhalt ui={ui} />}
		</section>
	);
}

function Inhalt({ ui }: { ui: FpUi }) {
	const v = rechnen(ui, useStand(ui.probe));
	const { tun } = ui;
	const wiePlan = <span className="faint">{t`wie Plan`}</span>;
	return (
		<div className="sa-probe" id="saProbe">
			<div className="sa-probe-regler">
				{v.regler.map((r) => (
					<label key={r.key} className="sa-regler">
						<span className="sa-regler-kopf">
							<span>{r.titel}</span>
							<b>{r.wert}</b>
						</span>
						<input type="range" min={r.min} max={r.max} step={r.step} value={r.wert0} onChange={(e) => tun.probeSetzen({ [r.key]: +e.target.value })} aria-valuetext={r.wert} />
						<small>{r.hinweis}</small>
					</label>
				))}{' '}
				{v.lang45.map((x) => (
					<label key={x.i} className="toggle">
						<input type="checkbox" checked={x.an} onChange={(e) => tun.probeLang45(x.i, e.target.checked)} />
						<span className="track" />
						{t`${x.name}: 45 Beitragsjahre`}
					</label>
				))}
			</div>
			<div className="sa-probe-ergebnis">
				<div className="table-wrap">
					<table className="data">
						<thead>
							<tr>
								<th>
									<HeutigTag ui={ui} />
								</th>
								<th>{t`Plan`}</th>
								<th>{t`Durchgespielt`}</th>
							</tr>
						</thead>
						<tbody>
							<tr>
								<td>{t`Kapital Ende ${monthShort(v.last.mi)}`}</td>
								<td>{eur(v.last.saldo)}</td>
								<td className="strong">
									{v.pLast ? (
										<>
											{eur(v.pLast.saldo)}
											<small className={`sa-probe-diff ${v.diff < -0.5 ? 'neg' : v.diff > 0.5 ? 'pos' : ''}`}>{Math.abs(v.diff) < 0.5 ? t`gleich` : eur(v.diff, { sign: true })}</small>
										</>
									) : (
										wiePlan
									)}
								</td>
							</tr>
							{v.plan.urteil && (
								<>
									<tr>
										<td>{t`Ruhestand`}</td>
										<td className={v.plan.urteil.ok ? '' : 'neg'}>
											{v.plan.urteil.text}
											<small className="sa-probe-diff">{v.plan.urteil.zusatz}</small>
										</td>
										<td className={`strong ${v.probe?.urteil && !v.probe.urteil.ok ? 'neg' : ''}`}>
											{v.probe?.urteil ? (
												<>
													{v.probe.urteil.text}
													<small className="sa-probe-diff">{v.probe.urteil.zusatz}</small>
												</>
											) : (
												wiePlan
											)}
										</td>
									</tr>
									<tr>
										<td>{t`Frühestens in Rente`}</td>
										<td>{v.plan.frueh}</td>
										<td className="strong">{v.probe ? v.probe.frueh : wiePlan}</td>
									</tr>
								</>
							)}
						</tbody>
					</table>
				</div>
				<p className="sa-probe-satz">{v.teile.length ? t`Durchgespielt: ${v.teile.join(', ')}. Die gepunktete Linie im Diagramm zeigt den Verlauf.` : t`Bewege einen Regler, um die Wirkung zu sehen.`}</p>
				<div className="sa-probe-knoepfe">
					<button type="button" className="btn sm quiet" onClick={tun.probeZuruecksetzen} disabled={!v.teile.length}>
						{t`Zurücksetzen`}
					</button>
					<button type="button" className="btn sm primary" onClick={tun.probeAlsSzenario} disabled={!v.teile.length || v.voll} title={v.voll ? t`Es gehen höchstens ${MAX_SZENARIEN} Szenarien.` : ''}>
						<Zeichen name="plus" /> {t`Als Szenario anlegen`}
					</button>
				</div>
			</div>
		</div>
	);
}
