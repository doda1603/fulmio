import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { MONATE, NF0, eur, monthLong, monthShort, nowIdx, pctSatz, sum, ymToIdx } from '$lib/financePlan/format';
import { naechsteEtappe } from '$lib/financePlan/simulate';
import { abHeute, standHeute, standVor, tiefsterStand, ueberschussAb } from '$lib/financePlan/zeitraum';
import { CashflowDiagramm } from '../diagramme/Cashflow';
import { KapitalDiagramm, useKapital } from '../diagramme/Kapital';
import { KapitalListe } from '../diagramme/KapitalListe';
import { Lebenslinie, useLebenslinie } from '../diagramme/Lebenslinie';
import { Rosette } from '../Rosette';
import { szColor, type FpUi } from '../ui';
import { useStand } from '../useStand';
import { Zeichen } from '../Zeichen';
import { Ausgaben } from './Ausgaben';
import { Empfindlichkeit } from './Empfindlichkeit';
import { EtappenListe } from './EtappenListe';
import { HeutigTag } from './HeutigTag';
import { Jahre } from './Jahre';
import { Meilensteine } from './Meilensteine';
import { Probe } from './Probe';
import { Pruefen } from './Pruefen';
import { SollIst } from './SollIst';
import { Steuer } from './Steuer';
import { Vergleich } from './Vergleich';

interface Demnaechst {
	mi: number;
	what: string;
	amt: number | null;
	rec?: boolean;
}

function zusammenstellen(ui: FpUi) {
	const { App } = ui;
	// With "In heutigem Geld", every amount here is already converted; `nominal` is what really flows
	const { sim, nominal, heutig, etappen } = ui.anzeige()!, g = sim.sz.grund;
	const F = ui.fenster();
	const rows = sim.rows.slice(F.k0, F.k0 + F.n);
	const last = rows[rows.length - 1], lastNominal = nominal.rows[F.k0 + F.n - 1];
	const vor = standVor(sim, F.von);
	const ni = nowIdx();

	// Key figures from today: what has been is under "Plan und Wirklichkeit"
	const ab = abHeute(sim, ni);
	const heute = standHeute(sim, ni);
	const abweichung = heute.ist ? (App.sollIst?.punkte.find((p) => p.mi === heute.mi)?.diff ?? null) : null;

	// Coming up
	const from = Math.max(sim.start, ni);
	const list: Demnaechst[] = [];
	for (const r of nominal.rows) {
		if (r.mi < from) continue;
		if (r.mi >= from + 12 || list.length > 30) break;
		for (const i of r.items) if (i.r === 0 || i.r >= 6) list.push({ mi: r.mi, what: i.name, amt: i.art === 'einnahme' ? i.betrag : -i.betrag });
		for (const e of r.etappen) list.push({ mi: r.mi, what: t`Zieletappe: ${e.name}`, amt: e.entnahme ? -e.betrag : null });
		if (r.korr) list.push({ mi: r.mi, what: r.notiz ? t`Korrektur: ${r.notiz}` : t`Korrektur`, amt: r.korr });
	}
	for (const p of sim.sz.posten) {
		if (!p.aktiv || +p.rhythmus === 0) continue;
		const s = ymToIdx(p.start);
		if (+p.rhythmus <= 3 && s > from && s < from + 12) list.push({ mi: s, what: t`${p.name} beginnt`, amt: p.art === 'einnahme' ? p.betrag : -p.betrag, rec: +p.rhythmus === 1 });
		if (p.ende) {
			const e = ymToIdx(p.ende);
			if (e >= from && e < from + 12) list.push({ mi: e, what: t`${p.name} endet`, amt: null, rec: true });
		}
	}
	list.sort((a, b) => a.mi - b.mi);

	return {
		sim,
		g,
		F,
		heutig,
		rows,
		last,
		lastNominal,
		gain: last.saldo - vor.saldo,
		zinsen: sum(rows, (r) => r.zins),
		steuern: sum(rows, (r) => r.steuer),
		// Tax on the gain still inside the investment account only falls due on sale
		steuerOffen: sim.saetze.steuer ? Math.max(0, last.depot - last.kauf) * sim.saetze.steuer.pflicht * sim.saetze.steuer.satz : 0,
		compare: App.compare && App.data!.szenarien.length > 1,
		vergleich: ui.vergleich(),
		mitSchuld: vor.schuld > 0.5 || rows.some((r) => r.schuld > 0.5),
		mitWerte: vor.werte > 0.5 || rows.some((r) => r.werte > 0.5),
		depot: !!sim.sz.depot,
		schulden: App.schulden && (vor.schuld > 0.5 || vor.werte > 0.5 || rows.some((r) => r.schuld > 0.5 || r.werte > 0.5)),
		msIn: etappen.filter((e) => e.t >= F.von && e.t <= F.bis).length,
		hatIst: sim.rows.some((r) => r.ist !== null && r.mi >= F.von - 1 && r.mi <= F.bis),
		heute,
		abweichung,
		/** the plan has not begun yet or has ended: then the first months count */
		vonAnfang: ab !== ni,
		ue: ueberschussAb(sim.rows, ab, F.bis),
		min: tiefsterStand(sim, ab, F.bis),
		firstNeg: sim.rows.find((r) => r.mi >= ab && r.mi <= F.bis && r.saldo < 0),
		etappen,
		okCount: etappen.filter((e) => e.ok).length,
		nextOpen: naechsteEtappe(etappen, ni),
		ni,
		yearly: F.n > 72,
		demnaechst: list,
	};
}

type Zahlen = ReturnType<typeof zusammenstellen>;

/* Overview tab: capital, key figures, income and expenses and coming up; the other blocks are their own components */
export function Ueberblick({ ui }: { ui: FpUi }) {
	const v = zusammenstellen(ui);
	const meilensteine = ui.anzeige()?.meilensteine;
	return (
		<>
			<Hinweise ui={ui} />
			<Kapital ui={ui} v={v} />
			{v.vergleich ? <Vergleich ui={ui} v={v.vergleich} /> : <Kennzahlen ui={ui} v={v} />}
			<Pruefen ui={ui} />
			<Empfindlichkeit ui={ui} />
			<Probe ui={ui} />
			<SollIst ui={ui} />
			<EtappenListe ui={ui} />
			{meilensteine && <Meilensteine ui={ui} m={meilensteine} />}
			<div className="grid-2">
				<section className="block">
					<div className="block-head">
						<h2>
							{t`Einnahmen und Ausgaben`}
							<HeutigTag ui={ui} />
						</h2>
						<div className="legend">
							<span>
								<i className="bar" style={{ background: 'var(--in)' }} />
								{t`Einnahmen`}
							</span>
							<span>
								<i className="bar" style={{ background: 'var(--out)' }} />
								{t`Ausgaben`}
							</span>
							<span>
								<i style={{ background: 'var(--text)' }} />
								{t`Überschuss`}
							</span>
						</div>
					</div>
					<p className="muted" style={{ fontSize: '13.5px', margin: '-8px 0 10px' }}>
						{v.yearly ? t`Summen pro Jahr.` : t`Pro Monat.`} {t`Der pauschale Überschuss zählt als Einnahme. Entnahmen für Zieletappen siehst du im Kapitalverlauf.`}
					</p>
					<CashflowDiagramm ui={ui} label={v.yearly ? t`Einnahmen und Ausgaben pro Jahr` : t`Einnahmen und Ausgaben pro Monat`} />
				</section>
				<DemnaechstBlock liste={v.demnaechst} />
			</div>
			<Ausgaben ui={ui} />
			<Jahre ui={ui} />
		</>
	);
}

/** Month-end closing and year in review, while they are due */
function Hinweise({ ui: { App, tun } }: { ui: FpUi }) {
	const { abschluss, rueckblick } = App;
	return (
		<>
			{abschluss && (
				<div className="sa-abs-hinweis" role="status">
					<p>
						<b>{t`${MONATE[abschluss.mi % 12]} ist vorbei.`}</b> {t`Kontostände eintragen, Ausgaben aus den Töpfen buchen und sehen, wie der Monat gegenüber dem Plan lief.`}
					</p>
					<div className="sa-abs-knoepfe">
						<button className="btn sm primary" onClick={() => tun.abschlussPanel()}>
							{t`Monat abschließen`}
						</button>
						<button className="icon-btn sm" onClick={tun.abschlussAusblenden} aria-label={t`Hinweis für ${MONATE[abschluss.mi % 12]} ausblenden`} title={t`Für diesen Monat ausblenden`}>
							<Zeichen name="x" />
						</button>
					</div>
				</div>
			)}
			{rueckblick !== null && (
				<div className="sa-abs-hinweis" role="status">
					<p>
						<b>{t`Euer Jahr ${rueckblick} im Rückblick.`}</b> {t`Wie es gegenüber dem Plan lief, was die Töpfe hergaben und was ${rueckblick + 1} ansteht.`}
					</p>
					<div className="sa-abs-knoepfe">
						<button className="btn sm primary" onClick={() => tun.rueckblickPanel(rueckblick)}>
							{t`Rückblick ansehen`}
						</button>
						<button className="icon-btn sm" onClick={tun.rueckblickAusblenden} aria-label={t`Hinweis zum Jahresrückblick ausblenden`} title={t`Ausblenden`}>
							<Zeichen name="x" />
						</button>
					</div>
				</div>
			)}
		</>
	);
}

/** The large number with capital chart, lifeline and switches */
function Kapital({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const kapital = useKapital(ui), leben = useLebenslinie(ui, kapital.bild?.achse ?? null);
	const von = monthLong(v.F.von), bis = monthLong(v.last.mi);
	const verlauf = v.heutig ? t`Kapitalverlauf in heutigem Geld von ${von} bis ${bis}.` : t`Kapitalverlauf von ${von} bis ${bis}.`;
	return (
		<section className="hero" aria-labelledby="heroLabel">
			<Rosette />
			<div className="hero-head">
				<div>
					<p className="hero-label" id="heroLabel">
						{t`Kapital Ende ${monthLong(v.last.mi)}`}
						{v.heutig && <>, {t`in heutigem Geld`}</>}
						{v.compare && <>, {t`Szenario „${v.sim.sz.name}“`}</>}
					</p>
					<p className={`hero-value ${v.last.saldo < 0 ? 'negative' : ''}`}>{eur(kapital.stand)}</p>
					<p className="hero-sub">
						<Kapitalsatz v={v} />
					</p>
				</div>
				<Legende ui={ui} v={v} />
			</div>
			<KapitalDiagramm
				kapital={kapital}
				phase={leben.phase}
				label={`${verlauf} ${v.compare ? t`Mit den Pfeiltasten durch die Monate gehen, hoch und runter wechselt die Linie.` : t`Mit den Pfeiltasten durch die Monate gehen.`}`}
			/>
			<Lebenslinie leben={leben} />
			<Steuer ui={ui} wo="karte" />
			<KapitalListe ui={ui} kapital={kapital} />
		</section>
	);
}

/** The sentence below the large number */
function Kapitalsatz({ v }: { v: Zahlen }) {
	const { last } = v;
	const konto = eur(v.lastNominal.saldo), inflation = pctSatz(+v.g.inflation), real = eur(last.real);
	const depot = eur(last.depot), spar = eur(last.spar), steuer = eur(v.steuerOffen);
	return (
		<>
			{v.heutig && v.g.inflation ? (
				<>
					<Trans>
						Auf dem Konto stehen dann <b>{konto}</b>, umgerechnet mit {inflation} Inflation im Jahr.
					</Trans>{' '}
				</>
			) : !v.heutig && v.g.inflation ? (
				<>
					<Trans>
						In heutigem Geld etwa <b>{real}</b>.
					</Trans>{' '}
				</>
			) : null}
			<Zuwachs v={v} />
			{v.depot && (
				<>
					{' '}
					<Trans>
						Im Depot liegen dann <b>{depot}</b>, auf dem Sparkonto <b>{spar}</b>.
					</Trans>
				</>
			)}
			{v.steuerOffen >= 1 && (
				<>
					{' '}
					<Trans>
						Wer das Depot dann ganz verkauft, zahlt darauf noch bis zu <b>{steuer}</b> Steuern.
					</Trans>
				</>
			)}
			{(last.werte > 0.5 || v.mitSchuld) && (
				<>
					{' '}
					<Vermoegen last={last} />
				</>
			)}
		</>
	);
}

/** How much has been added in the period, and how much of it is interest */
function Zuwachs({ v }: { v: Zahlen }) {
	const plus = eur(v.gain, { sign: true }), zinsen = eur(v.zinsen - v.steuern), steuern = eur(v.steuern);
	const mitZinsen = v.zinsen >= 1 && !v.heutig, mitSteuern = v.steuern >= 1;
	if (v.F.ganz || v.F.von === v.sim.start) {
		const beginn = monthLong(v.sim.start);
		if (!mitZinsen)
			return (
				<Trans>
					<b>{plus}</b> seit Beginn im {beginn}.
				</Trans>
			);
		return mitSteuern ? (
			<Trans>
				<b>{plus}</b> seit Beginn im {beginn}, davon <b>{zinsen}</b> Zinsen nach Abzug von <b>{steuern}</b> Steuern.
			</Trans>
		) : (
			<Trans>
				<b>{plus}</b> seit Beginn im {beginn}, davon <b>{zinsen}</b> Zinsen.
			</Trans>
		);
	}
	const vorher = monthLong(v.F.von - 1);
	if (!mitZinsen)
		return (
			<Trans>
				<b>{plus}</b> gegenüber Ende {vorher}.
			</Trans>
		);
	return mitSteuern ? (
		<Trans>
			<b>{plus}</b> gegenüber Ende {vorher}, davon <b>{zinsen}</b> Zinsen nach Abzug von <b>{steuern}</b> Steuern.
		</Trans>
	) : (
		<Trans>
			<b>{plus}</b> gegenüber Ende {vorher}, davon <b>{zinsen}</b> Zinsen.
		</Trans>
	);
}

/** Assets and debts at the end of the period, and what is left with them */
function Vermoegen({ last }: { last: Zahlen['last'] }) {
	const werte = eur(last.werte), schuld = eur(last.schuld), gesamt = eur(last.saldo - last.schuld + last.werte), netto = eur(last.saldo - last.schuld);
	if (last.werte > 0.5)
		return last.schuld > 0.5 ? (
			<Trans>
				Vermögenswerte dann <b>{werte}</b>, Restschuld der Kredite <b>{schuld}</b>, Gesamtvermögen <b>{gesamt}</b>.
			</Trans>
		) : (
			<Trans>
				Vermögenswerte dann <b>{werte}</b>, Gesamtvermögen <b>{gesamt}</b>.
			</Trans>
		);
	return last.schuld > 0.5 ? (
		<Trans>
			Restschuld der Kredite dann <b>{schuld}</b>, nach Abzug der Schulden <b>{netto}</b>.
		</Trans>
	) : (
		t`Die Kredite sind bis dahin getilgt.`
	);
}

/** What the lines in the capital chart mean */
function Legende({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { App, tun } = ui;
	const probe = useStand(ui.probe);
	const szs = App.data!.szenarien;
	const band = App.bandZeigen ? App.band : null;
	return (
		<div className="legend">
			{v.compare ? (
				szs.map((s) =>
					s.id === v.sim.sz.id || szs.length < 3 ? (
						<span key={s.id}>
							<i style={{ background: szColor(s) }} />
							{s.name}
						</span>
					) : (
						<button key={s.id} type="button" className="sa-leg" onClick={() => tun.vergleichLinie(s.id)} aria-pressed={!ui.linieAus(s.id)} title={ui.linieAus(s.id) ? t`Linie zeigen` : t`Linie ausblenden`}>
							<i style={{ background: szColor(s) }} />
							{s.name}
						</button>
					),
				)
			) : (
				<span>
					<i style={{ background: szColor(v.sim.sz) }} />
					{t`Kapital am Monatsende`}
				</span>
			)}
			{v.depot && !v.compare && !band && (
				<span>
					<i className="sa-depot" />
					{t`davon Depot`}
				</span>
			)}
			{probe.offen && probe.ergebnis && !v.compare && (
				<span>
					<i className="sa-probe" />
					{t`Durchgespielt`}
				</span>
			)}
			{band && !v.compare && (
				<span title={t`Mit schwankendem Depot (${band.schwankung} % im Jahr) landet das Kapital in 8 von 10 Verläufen in diesem Band`}>
					<i className="sa-band" style={{ background: szColor(v.sim.sz) }} />
					{t`8 von 10 Verläufen`}
				</span>
			)}
			{v.schulden && (
				<span>
					<i className="dash sa-netto" />
					{v.mitWerte ? t`Gesamtvermögen` : t`Nach Abzug der Schulden`}
				</span>
			)}
			{v.msIn > 0 && (
				<span>
					<i className="dia" />
					{t`Zieletappe`}
				</span>
			)}
			{v.hatIst && (
				<span>
					<i className="dotm" />
					{t`Ist-Stand`}
				</span>
			)}
		</div>
	);
}

function Kennzahlen({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { heute, ue, min, nextOpen } = v;
	return (
		<section className="stats" aria-label={t`Kennzahlen`}>
			<div className="stat">
				<p className="stat-label">{heute.vorBeginn ? t`Startkapital` : heute.mi < v.ni - 1 ? t`Letzter Stand im Plan` : t`Stand heute`}</p>
				<p className={`stat-value ${heute.wert < 0 ? 'neg' : ''}`}>{eur(heute.wert)}</p>
				<p className="stat-sub">
					{heute.vorBeginn ? (
						t`zu Beginn im ${monthLong(v.sim.start)}`
					) : (
						<>
							{heute.ist ? t`Ist-Stand Ende ${monthLong(heute.mi)}` : t`laut Plan, Ende ${monthLong(heute.mi)}`}
							{v.abweichung !== null && Math.abs(v.abweichung) >= 0.5 && <>, {v.abweichung > 0 ? t`${eur(v.abweichung)} über dem Plan` : t`${eur(-v.abweichung)} unter dem Plan`}</>}
						</>
					)}
				</p>
			</div>
			<div className="stat">
				<p className="stat-label">{t`Überschuss pro Monat`}</p>
				<p className={`stat-value ${ue.proMonat < 0 ? 'neg' : ''}`}>{eur(ue.proMonat, { sign: true })}</p>
				<p className="stat-sub">
					{ue.monate === 1 ? t`im letzten Monat des Plans` : v.vonAnfang ? t`Schnitt der ersten ${ue.monate} Monate` : t`Schnitt der nächsten ${ue.monate} Monate`}
					{ue.quote !== null && isFinite(ue.quote) && <>, {t({ message: `Sparquote ${NF0.format(ue.quote).replace('-', '−')} %`, context: 'after a comma' })}</>}
				</p>
			</div>
			<div className="stat">
				<p className="stat-label">{v.vonAnfang ? t`Tiefster Stand` : t`Tiefster Stand ab heute`}</p>
				<p className={`stat-value ${min.wert < 0 ? 'neg' : ''}`}>{eur(min.wert)}</p>
				{v.firstNeg ? (
					<p className="stat-sub warn">
						<Zeichen name="warn" />
						{t`im Minus ab ${monthLong(v.firstNeg.mi)}`}
					</p>
				) : (
					<p className="stat-sub">{min.mi !== null ? t`im ${monthLong(min.mi)}` : v.vonAnfang ? t`zu Beginn, darunter fällt es nicht` : t`jetzt, darunter fällt es nicht mehr`}</p>
				)}
			</div>
			<div className="stat">
				<p className="stat-label">{t`Zieletappen auf Kurs`}</p>
				<p className="stat-value">{v.etappen.length ? t`${v.okCount} von ${v.etappen.length}` : '–'}</p>
				<p className="stat-sub">
					{nextOpen
						? t`als Nächstes: ${nextOpen.auto ? nextOpen.e.name : `${nextOpen.e.name}, ${monthShort(nextOpen.t)}`}`
						: v.etappen.length
							? t`alle Zielmonate liegen hinter dir`
							: t`noch keine angelegt`}
				</p>
			</div>
		</section>
	);
}

/** One-off, infrequent and ending payments of the next twelve months */
function DemnaechstBlock({ liste }: { liste: Demnaechst[] }) {
	return (
		<section className="block">
			<div className="block-head">
				<h2>{t`Demnächst`}</h2>
			</div>
			{!liste.length ? (
				<p className="empty-note">{t`In den nächsten zwölf Monaten stehen keine besonderen Zahlungen an. Einmalige und jährliche Posten erscheinen hier.`}</p>
			) : (
				<>
					<ul className="upcoming">
						{liste.slice(0, 9).map((x, i) => (
							<li key={i}>
								<span className="when">{monthShort(x.mi)}</span>
								<span className="what" title={x.what}>
									{x.what}
								</span>
								<span className={`amt ${x.amt !== null && x.amt > 0 ? 'pos' : ''}`}>
									{x.amt !== null && (
										<>
											{x.amt > 0 ? '+' : '−'}
											{eur(Math.abs(x.amt))}
											{x.rec && (
												<span className="faint" style={{ fontWeight: 500 }}>
													{' '}
													{t`mtl.`}
												</span>
											)}
										</>
									)}
								</span>
							</li>
						))}
					</ul>
					{liste.length > 9 && (
						<p className="faint" style={{ fontSize: '13px', marginTop: '8px' }}>
							{t`und ${liste.length - 9} weitere in den nächsten zwölf Monaten`}
						</p>
					)}
				</>
			)}
		</section>
	);
}
