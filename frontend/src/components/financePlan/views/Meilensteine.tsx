import { t } from '@lingui/core/macro';
import { eur, monthLong, monthShort, NF0, nowIdx } from '$lib/financePlan/format';
import { bisDahin, type Meilensteine as MeilensteinDaten } from '$lib/financePlan/meilensteine';
import { useErstmals } from '../diagramm';
import { ErtraegeDiagramm } from '../diagramme/Ertraege';
import type { FpUi } from '../ui';
import { HeutigTag } from './HeutigTag';
import { eigene } from './stile';

/** Ring toward the next amount: radius and circumference */
const R = 46, U = 2 * Math.PI * R;

/* Overview: milestones of the scenario shown ($lib/financePlan/meilensteine). On the left, what you save each year and
   what the savings earn, on the right the ring toward the next round amount and all
   milestones in order. No CSS of its own: finanzplan.css. */
export function Meilensteine({ ui, m }: { ui: FpUi; m: MeilensteinDaten }) {
	const auf = useErstmals('meilensteine');
	const heute = nowIdx();
	const f = m.fortschritt;
	const ziel = m.liste.find((x) => x.art === 'betrag' && !x.erreicht && x.mi !== null) ?? null;
	const kreuz = m.liste.find((x) => x.art === 'kreuzung' && x.mi !== null) ?? null;
	const entnommen = m.jahre.some((j) => j.gespart < -0.5);
	const zuBeginn = !!f && f.mi < ui.App.sim!.start;
	return (
		<section className="block sa-ms" aria-labelledby="saMsKopf">
			<div className="block-head">
				<h2 id="saMsKopf">
					{t`Meilensteine`}
					<HeutigTag ui={ui} />
				</h2>
				{m.naechster ? (
					<p>{t`Als Nächstes: ${m.naechster.titel}, ${bisDahin(m.naechster.mi!, heute)}`}</p>
				) : (
					m.liste.some((x) => x.erreicht) && <p>{t`Alles, was der Plan erreicht, ist geschafft.`}</p>
				)}
			</div>
			<div className="grid-2 sa-ms-raster">
				<div className="sa-ms-teil">
					<h3>{t`Gespart oder verdient?`}</h3>
					<p className="sa-br-satz">{kreuz ? kreuz.satz : t`Wie viel ihr im Jahr spart und wie viel das Ersparte im selben Jahr einbringt, nach Steuern.`}</p>
					<div className="legend sa-ms-legende">
						<span>
							<i className="bar" style={{ background: 'var(--in)' }} />
							{t`Gespart`}
						</span>
						{entnommen && (
							<span>
								<i className="bar" style={{ background: 'var(--out)' }} />
								{t`Dem Ersparten entnommen`}
							</span>
						)}
						<span>
							<i style={{ background: 'var(--brass)' }} />
							{t`Erträge`}
						</span>
					</div>
					<ErtraegeDiagramm
						ui={ui}
						label={m.kreuzung !== null
							? t`Je Jahr: gespart und Erträge des Ersparten, ab ${m.kreuzung} sind die Erträge höher. Mit den Pfeiltasten durch die Jahre gehen.`
							: t`Je Jahr: gespart und Erträge des Ersparten. Mit den Pfeiltasten durch die Jahre gehen.`}
					/>
				</div>
				<div className="sa-ms-teil">
					{f && ziel && (
						<div className="sa-ms-ziel">
							<div className={`sa-ms-ring ${auf ? 'auf' : ''}`} role="img" aria-label={t`${NF0.format(f.anteil * 100)} % des Wegs von ${eur(f.von)} zu ${ziel.titel}`}>
								<svg viewBox="0 0 112 112" aria-hidden="true">
									<circle className="spur" cx="56" cy="56" r={R} />
									<circle className="fort" cx="56" cy="56" r={R} transform="rotate(-90 56 56)" strokeDasharray={U} strokeDashoffset={U * (1 - f.anteil)} style={eigene({ '--u': U })} />
								</svg>
								<span className="sa-ms-ring-zahl" aria-hidden="true">
									{NF0.format(f.anteil * 100)}
									<small>%</small>
								</span>
							</div>
							<div className="sa-ms-ziel-text">
								<p className="stat-label">{t`Auf dem Weg zu`}</p>
								<p className="stat-value">{ziel.titel}</p>
								<p className="stat-sub">
									{zuBeginn ? t`Zu Beginn ${eur(f.jetzt)}, es fehlen ${eur(f.bis - f.jetzt)}.` : t`Ende ${monthShort(f.mi)} ${eur(f.jetzt)}, es fehlen ${eur(f.bis - f.jetzt)}.`} {t`Laut Plan im ${monthLong(ziel.mi!)}.`}
								</p>
							</div>
						</div>
					)}
					{m.liste.length ? (
						<ol className="sa-ms-liste">
							{m.liste.map((x) => (
								<li key={x.key} className={`sa-ms-punkt ${x.erreicht ? 'erreicht' : x.mi === null ? 'fern' : x === m.naechster ? 'naechster' : ''}`}>
									<span className="sa-ms-knoten" aria-hidden="true">
										{x.erreicht && (
											<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
												<path d="M6 12.5l4 4L18 8" />
											</svg>
										)}
									</span>{' '}
									<div>
										<b>{x.titel}</b>
										<small>
											{x.mi === null ? t`nicht im Plan` : x.erreicht ? t`erreicht im ${monthLong(x.mi)}` : `${monthLong(x.mi)}, ${bisDahin(x.mi, heute)}`}
											{x.alter ? ` · ${x.alter}` : ''}
										</small>
										{/* For amounts, only if the plan does not reach them; the crossover is already stated above the chart */}
										{(x.mi === null || x.art === 'frei') && <p>{x.satz}</p>}
									</div>
								</li>
							))}
						</ol>
					) : (
						<p className="empty-note">{t`Sobald das Kapital wächst, erscheinen hier runde Beträge und wann das Ersparte mehr einbringt, als ihr spart.`}</p>
					)}
				</div>
			</div>
		</section>
	);
}
