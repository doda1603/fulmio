import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { eur, monthLong, NF0 } from '$lib/financePlan/format';
import { QUELLEN, quelleName, type Quellen as QuellenDaten } from '$lib/financePlan/quellen';
import type { RenteErgebnis } from '$lib/financePlan/simulate';
import { percent } from '$lib/i18n/format';
import { useErstmals } from '../diagramm';
import { QuellenDiagramm } from '../diagramme/Quellen';
import type { FpUi } from '../ui';
import { von100 } from './bandText';
import { HeutigTag } from './HeutigTag';
import { eigene } from './stile';

/** Ring over the whole retirement: radius and circumference */
const R = 46, U = 2 * Math.PI * R;
/** The largest source in the middle of the ring, named briefly */
const KURZ = { rente: t`Rente`, einnahmen: t`Einnahmen`, spar: t`Sparkonto`, depot: t`Depot`, luecke: t`fehlt` } as const;
const PUNKTE = Array.from({ length: 100 }, (_, i) => ({ i, x: 6 + (i % 10) * 12, y: 6 + Math.floor(i / 10) * 12 }));

/** Ring segments of the sources with their share, in order */
function ringstuecke(q: QuellenDaten) {
	const monate = q.jahre.reduce((s, j) => s + j.n, 0);
	let ab = 0;
	return QUELLEN.filter((k) => q.anteil[k] >= 0.0005).map((k) => {
		const len = q.anteil[k] * U, s = { k, len, ab, anteil: q.anteil[k], mtl: monate ? q.summe[k] / monate : 0 };
		ab += len;
		return s;
	});
}
const prozent = (x: number) => percent(NF0.format(Math.round(x * 100)));

/* Pension tab: "Woher das Geld im Ruhestand kommt". On the left, expenses per year stacked by source,
   on the right the ring over the whole retirement with shares and amounts, below, with a fluctuating
   investment account, 100 dots, each one a possible course, filled where the money lasts. Calculation in
   $lib/financePlan/quellen. No CSS of its own: finanzplan.css. */
export function Quellen({ ui }: { ui: FpUi }) {
	const auf = useErstmals('quellen');
	const q = ui.quellen();
	if (!q || !q.jahre.length || q.summe.ausgaben < 1) return null;
	const { App } = ui;
	const depot = !!ui.S().depot;
	const ring = ringstuecke(q);
	const mitte = ring.reduce<(typeof ring)[number] | null>((m, s) => (!m || s.anteil > m.anteil ? s : m), null);
	const band = App.band && App.band.rente ? { reicht: von100(App.band.rente.reicht), schwankung: App.band.schwankung } : null;
	const ende = (App.rente as RenteErgebnis | null)?.endeMi ?? null;
	const anteile = ring.map((s) => `${quelleName(s.k, depot)} ${prozent(s.anteil)}`).join(', ');
	return (
		<section className="block sa-qu" aria-labelledby="saQuKopf">
			<div className="block-head">
				<h2 id="saQuKopf">
					{t`Woher das Geld im Ruhestand kommt`}
					<HeutigTag ui={ui} />
				</h2>
				<p>{t`pro Monat im Schnitt des Jahres`}</p>
			</div>
			<p className="sa-qu-satz">{q.satz}</p>
			<div className="grid-2 sa-qu-raster">
				<div className="sa-qu-teil">
					<div className="legend sa-qu-legende">
						{QUELLEN.filter((k) => q.summe[k] >= 0.5).map((k) => (
							<span key={k}>
								<i className={`bar qu-${k}`} />
								{quelleName(k, depot)}
							</span>
						))}
						<span>
							<i className="sa-qu-linie" />
							{t`Ausgaben`}
						</span>
					</div>
					<QuellenDiagramm
						ui={ui}
						label={t`Ausgaben im Ruhestand je Jahr nach Quellen: ${anteile}. Mit den Pfeiltasten durch die Jahre gehen.`}
					/>
				</div>
				<div className="sa-qu-teil">
					<div className="sa-qu-ring-karte">
						<div className={`sa-qu-ring ${auf ? 'auf' : ''}`} aria-hidden="true">
							<svg viewBox="0 0 112 112">
								{ring.map((s) => (
									<circle
										key={s.k}
										className={`qu-${s.k}`}
										cx="56"
										cy="56"
										r={R}
										transform="rotate(-90 56 56)"
										strokeDasharray={`${Math.max(0, s.len - 1.5)} ${U}`}
										strokeDashoffset={-s.ab}
									/>
								))}
							</svg>
							{mitte && (
								<span className="sa-qu-ring-zahl">
									{prozent(mitte.anteil)}
									<small>{mitte.k === 'spar' && !depot ? t`Erspartes` : KURZ[mitte.k]}</small>
								</span>
							)}
						</div>
						<ul className="sa-qu-anteile">
							{ring.map((s) => (
								<li key={s.k}>
									<i className={`qu-${s.k}`} />
									<span>{quelleName(s.k, depot)}</span>
									<b>{prozent(s.anteil)}</b>
									<small>{t`${eur(s.mtl)} im Monat`}</small>
								</li>
							))}
						</ul>
					</div>
					{band && <Punkte {...band} ende={ende} auf={auf} />}
				</div>
			</div>
		</section>
	);
}

/** With a fluctuating investment account: in how many of 100 courses the money lasts */
function Punkte({ reicht, schwankung, ende, auf }: { reicht: number; schwankung: number; ende: number | null; auf: boolean }) {
	return (
		<div className="sa-qu-punkte-karte">
			<svg className={`sa-qu-punkte ${auf ? 'auf' : ''}`} viewBox="0 0 120 120" role="img" aria-label={t`${reicht} von 100 Verläufen reichen`}>
				{PUNKTE.map((p) => (
					<circle key={p.i} className={p.i < reicht ? 'ja' : 'nein'} cx={p.x} cy={p.y} r="4.2" style={eigene({ '--i': p.i })} />
				))}
			</svg>{' '}
			<div>
				<p className="stat-value">
					<Trans>
						{reicht} <small>von 100</small>
					</Trans>
				</p>
				<p className="stat-sub">
					{ende !== null
						? t`In so vielen Verläufen mit schwankendem Depot (${schwankung} % im Jahr) reicht das Geld bis ${monthLong(ende)}.`
						: t`In so vielen Verläufen mit schwankendem Depot (${schwankung} % im Jahr) reicht das Geld.`}{' '}
					{t`Jeder Punkt ist ein möglicher Verlauf.`}
				</p>
			</div>
		</div>
	);
}
