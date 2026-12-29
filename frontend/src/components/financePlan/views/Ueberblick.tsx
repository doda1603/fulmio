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
		for (const e of r.etappen) list.push({ mi: r.mi, what: `Zieletappe: ${e.name}`, amt: e.entnahme ? -e.betrag : null });
		if (r.korr) list.push({ mi: r.mi, what: r.notiz ? `Korrektur: ${r.notiz}` : 'Korrektur', amt: r.korr });
	}
	for (const p of sim.sz.posten) {
		if (!p.aktiv || +p.rhythmus === 0) continue;
		const s = ymToIdx(p.start);
		if (+p.rhythmus <= 3 && s > from && s < from + 12) list.push({ mi: s, what: `${p.name} beginnt`, amt: p.art === 'einnahme' ? p.betrag : -p.betrag, rec: +p.rhythmus === 1 });
		if (p.ende) {
			const e = ymToIdx(p.ende);
			if (e >= from && e < from + 12) list.push({ mi: e, what: `${p.name} endet`, amt: null, rec: true });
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
							Einnahmen und Ausgaben
							<HeutigTag ui={ui} />
						</h2>
						<div className="legend">
							<span>
								<i className="bar" style={{ background: 'var(--in)' }} />
								Einnahmen
							</span>
							<span>
								<i className="bar" style={{ background: 'var(--out)' }} />
								Ausgaben
							</span>
							<span>
								<i style={{ background: 'var(--text)' }} />
								Überschuss
							</span>
						</div>
					</div>
					<p className="muted" style={{ fontSize: '13.5px', margin: '-8px 0 10px' }}>
						{v.yearly ? 'Summen pro Jahr' : 'Pro Monat'}. Der pauschale Überschuss zählt als Einnahme. Entnahmen für Zieletappen siehst du im Kapitalverlauf.
					</p>
					<CashflowDiagramm ui={ui} label={`Einnahmen und Ausgaben ${v.yearly ? 'pro Jahr' : 'pro Monat'}`} />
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
						<b>{MONATE[abschluss.mi % 12]} ist vorbei.</b> Kontostände eintragen, Ausgaben aus den Töpfen buchen und sehen, wie der Monat gegenüber dem Plan lief.
					</p>
					<div className="sa-abs-knoepfe">
						<button className="btn sm primary" onClick={() => tun.abschlussPanel()}>
							Monat abschließen
						</button>
						<button className="icon-btn sm" onClick={tun.abschlussAusblenden} aria-label={`Hinweis für ${MONATE[abschluss.mi % 12]} ausblenden`} title="Für diesen Monat ausblenden">
							<Zeichen name="x" />
						</button>
					</div>
				</div>
			)}
			{rueckblick !== null && (
				<div className="sa-abs-hinweis" role="status">
					<p>
						<b>Euer Jahr {rueckblick} im Rückblick.</b> Wie es gegenüber dem Plan lief, was die Töpfe hergaben und was {rueckblick + 1} ansteht.
					</p>
					<div className="sa-abs-knoepfe">
						<button className="btn sm primary" onClick={() => tun.rueckblickPanel(rueckblick)}>
							Rückblick ansehen
						</button>
						<button className="icon-btn sm" onClick={tun.rueckblickAusblenden} aria-label="Hinweis zum Jahresrückblick ausblenden" title="Ausblenden">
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
	return (
		<section className="hero" aria-labelledby="heroLabel">
			<Rosette />
			<div className="hero-head">
				<div>
					<p className="hero-label" id="heroLabel">
						Kapital Ende {monthLong(v.last.mi)}
						{v.heutig && ', in heutigem Geld'}
						{v.compare && `, Szenario „${v.sim.sz.name}“`}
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
				label={`Kapitalverlauf${v.heutig ? ' in heutigem Geld' : ''} von ${monthLong(v.F.von)} bis ${monthLong(v.last.mi)}. Mit den Pfeiltasten durch die Monate gehen${v.compare ? ', hoch und runter wechselt die Linie' : ''}.`}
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
	return (
		<>
			{v.heutig && v.g.inflation ? (
				<>
					Auf dem Konto stehen dann <b>{eur(v.lastNominal.saldo)}</b>, umgerechnet mit {pctSatz(+v.g.inflation)} Inflation im Jahr.{' '}
				</>
			) : !v.heutig && v.g.inflation ? (
				<>
					In heutigem Geld etwa <b>{eur(last.real)}</b>.{' '}
				</>
			) : null}
			<b>{eur(v.gain, { sign: true })}</b> {v.F.ganz || v.F.von === v.sim.start ? `seit Beginn im ${monthLong(v.sim.start)}` : `gegenüber Ende ${monthLong(v.F.von - 1)}`}
			{v.zinsen >= 1 && !v.heutig && (
				<>
					, davon <b>{eur(v.zinsen - v.steuern)}</b> Zinsen
					{v.steuern >= 1 && (
						<>
							{' '}
							nach Abzug von <b>{eur(v.steuern)}</b> Steuern
						</>
					)}
				</>
			)}
			.
			{v.depot && (
				<>
					{' '}
					Im Depot liegen dann <b>{eur(last.depot)}</b>, auf dem Sparkonto <b>{eur(last.spar)}</b>.
				</>
			)}
			{v.steuerOffen >= 1 && (
				<>
					{' '}
					Wer das Depot dann ganz verkauft, zahlt darauf noch bis zu <b>{eur(v.steuerOffen)}</b> Steuern.
				</>
			)}
			{last.werte > 0.5 ? (
				<>
					{' '}
					Vermögenswerte dann <b>{eur(last.werte)}</b>
					{last.schuld > 0.5 && (
						<>
							, Restschuld der Kredite <b>{eur(last.schuld)}</b>
						</>
					)}
					, Gesamtvermögen <b>{eur(last.saldo - last.schuld + last.werte)}</b>.
				</>
			) : v.mitSchuld ? (
				<>
					{' '}
					{last.schuld > 0.5 ? (
						<>
							Restschuld der Kredite dann <b>{eur(last.schuld)}</b>, nach Abzug der Schulden <b>{eur(last.saldo - last.schuld)}</b>.
						</>
					) : (
						'Die Kredite sind bis dahin getilgt.'
					)}
				</>
			) : null}
		</>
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
						<button key={s.id} type="button" className="sa-leg" onClick={() => tun.vergleichLinie(s.id)} aria-pressed={!ui.linieAus(s.id)} title={ui.linieAus(s.id) ? 'Linie zeigen' : 'Linie ausblenden'}>
							<i style={{ background: szColor(s) }} />
							{s.name}
						</button>
					),
				)
			) : (
				<span>
					<i style={{ background: szColor(v.sim.sz) }} />
					Kapital am Monatsende
				</span>
			)}
			{v.depot && !v.compare && !band && (
				<span>
					<i className="sa-depot" />
					davon Depot
				</span>
			)}
			{probe.offen && probe.ergebnis && !v.compare && (
				<span>
					<i className="sa-probe" />
					Durchgespielt
				</span>
			)}
			{band && !v.compare && (
				<span title={`Mit schwankendem Depot (${band.schwankung} % im Jahr) landet das Kapital in 8 von 10 Verläufen in diesem Band`}>
					<i className="sa-band" style={{ background: szColor(v.sim.sz) }} />8 von 10 Verläufen
				</span>
			)}
			{v.schulden && (
				<span>
					<i className="dash sa-netto" />
					{v.mitWerte ? 'Gesamtvermögen' : 'Nach Abzug der Schulden'}
				</span>
			)}
			{v.msIn > 0 && (
				<span>
					<i className="dia" />
					Zieletappe
				</span>
			)}
			{v.hatIst && (
				<span>
					<i className="dotm" />
					Ist-Stand
				</span>
			)}
		</div>
	);
}

function Kennzahlen({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { heute, ue, min, nextOpen } = v;
	return (
		<section className="stats" aria-label="Kennzahlen">
			<div className="stat">
				<p className="stat-label">{heute.vorBeginn ? 'Startkapital' : heute.mi < v.ni - 1 ? 'Letzter Stand im Plan' : 'Stand heute'}</p>
				<p className={`stat-value ${heute.wert < 0 ? 'neg' : ''}`}>{eur(heute.wert)}</p>
				<p className="stat-sub">
					{heute.vorBeginn ? (
						`zu Beginn im ${monthLong(v.sim.start)}`
					) : (
						<>
							{heute.ist ? 'Ist-Stand' : 'laut Plan,'} Ende {monthLong(heute.mi)}
							{v.abweichung !== null && Math.abs(v.abweichung) >= 0.5 && `, ${eur(Math.abs(v.abweichung))} ${v.abweichung > 0 ? 'über' : 'unter'} dem Plan`}
						</>
					)}
				</p>
			</div>
			<div className="stat">
				<p className="stat-label">Überschuss pro Monat</p>
				<p className={`stat-value ${ue.proMonat < 0 ? 'neg' : ''}`}>{eur(ue.proMonat, { sign: true })}</p>
				<p className="stat-sub">
					{ue.monate === 1 ? 'im letzten Monat des Plans' : `Schnitt der ${v.vonAnfang ? 'ersten' : 'nächsten'} ${ue.monate} Monate`}
					{ue.quote !== null && isFinite(ue.quote) && `, Sparquote ${NF0.format(ue.quote).replace('-', '−')} %`}
				</p>
			</div>
			<div className="stat">
				<p className="stat-label">Tiefster Stand{v.vonAnfang ? '' : ' ab heute'}</p>
				<p className={`stat-value ${min.wert < 0 ? 'neg' : ''}`}>{eur(min.wert)}</p>
				{v.firstNeg ? (
					<p className="stat-sub warn">
						<Zeichen name="warn" />
						im Minus ab {monthLong(v.firstNeg.mi)}
					</p>
				) : (
					<p className="stat-sub">{min.mi === null ? (v.vonAnfang ? 'zu Beginn, darunter fällt es nicht' : 'jetzt, darunter fällt es nicht mehr') : 'im ' + monthLong(min.mi)}</p>
				)}
			</div>
			<div className="stat">
				<p className="stat-label">Zieletappen auf Kurs</p>
				<p className="stat-value">{v.etappen.length ? `${v.okCount} von ${v.etappen.length}` : '–'}</p>
				<p className="stat-sub">
					{nextOpen
						? `als Nächstes: ${nextOpen.e.name}${nextOpen.auto ? '' : ', ' + monthShort(nextOpen.t)}`
						: v.etappen.length
							? 'alle Zielmonate liegen hinter dir'
							: 'noch keine angelegt'}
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
				<h2>Demnächst</h2>
			</div>
			{!liste.length ? (
				<p className="empty-note">In den nächsten zwölf Monaten stehen keine besonderen Zahlungen an. Einmalige und jährliche Posten erscheinen hier.</p>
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
													mtl.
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
							und {liste.length - 9} weitere in den nächsten zwölf Monaten
						</p>
					)}
				</>
			)}
		</section>
	);
}
