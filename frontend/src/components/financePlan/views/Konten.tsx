import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { eur, eurC, monthLong, pct, pctSatz, yearOf } from '$lib/financePlan/format';
import { kontenVerteilung, kontoPosten, personenVerteilung, privatGeld, type KontoZahlung, type PrivatGeld } from '$lib/financePlan/konten';
import { RUECKLAGENKONTO, SPARKONTO, rhythmusLabel } from '$lib/financePlan/model';
import { anzeigeName } from '$lib/financePlan/namen';
import { depotAnteil, notgroschenAm } from '$lib/financePlan/simulate';
import { GeldflussDiagramm } from '../diagramme/Geldfluss';
import type { FpUi } from '../ui';
import { mitFinger } from '../zeiger';
import { Zeichen } from '../Zeichen';

/** Without an account last, otherwise by amount, descending */
const ordnen = <T,>(m: Map<string, T>, wert: (x: T) => number) =>
	[...m.keys()].sort((a, b) => Number(a === '') - Number(b === '') || wert(m.get(b)!) - wert(m.get(a)!));
const pc = (a: number, b: number) => (b > 0 ? pct((a / b) * 100) : '–');

function zusammenstellen(ui: FpUi) {
	const { App } = ui, sim = App.sim!, posten = kontoPosten(ui.S());
	const mi = ui.kontoMonat();
	const k = kontenVerteilung(sim, posten, mi)!, vor = kontenVerteilung(sim, posten, mi - 1);
	const pv = personenVerteilung(sim, posten, mi), pvVor = pv ? personenVerteilung(sim, posten, mi - 1) : null;
	const rl = App.rl;
	// Investment account: what goes into it from the savings account this month and where the amount comes from
	const dp = sim.sz.depot;
	const r = sim.horizon.find((x) => x.mi === mi);
	const rVor = sim.horizon.find((x) => x.mi === mi - 1);
	const fest = sim.sz.monate[k.r.mk]?.depot;
	const anteil = dp ? depotAnteil(dp, mi) : 0;
	// Emergency fund not full yet: this much of the share stays in the savings account this month
	const boden = dp && r && fest === undefined ? notgroschenAm(sim, mi) : 0;
	const bleibt = boden && r ? Math.max(0, (Math.max(0, r.sparrate) * anteil) / 100 - Math.max(0, r.depotZu)) : 0;
	const depot = dp && r
		? { zu: r.depotZu, vor: rVor ? rVor.depotZu : null, verkauf: r.depotVerkauf, stand: r.depot, spar: r.spar, fest: fest !== undefined, anteil, boden, bleibt, halten: !!dp.halten }
		: null;
	const konten = ordnen(k.konten, (g) => g.sum).map((name) => {
		const g = k.konten.get(name)!;
		const kk = rl ? mi - rl.first : -1;
		return {
			name,
			g,
			vorG: vor ? (vor.konten.get(name) || { sum: 0 }).sum : null,
			// Reserve account: balance at the end of the month and jump to the tab
			rlStand: name === RUECKLAGENKONTO && rl && kk >= 0 && kk < rl.N ? rl.total[kk] : null,
		};
	});
	const personen = pv
		? ([1, 2] as const).map((w) => {
				const x = pv.P[w];
				// Private expenses from the personal money: apply to all scenarios, the plan does not count them
				const pg = privatGeld(App.data?.privat, w, x.eigenSum);
				return { w, x, xv: pvVor ? pvVor.P[w] : null, name: ui.personName(w), keys: ordnen(x.konten, (b) => b), pg };
			})
		: [];
	return { mi, k, vor, r: k.r, ein: k.r.items.filter((i) => i.art === 'einnahme'), pv, personen, konten, depot, gf: ui.geldfluss() };
}

type Zahlen = ReturnType<typeof zusammenstellen>;

/* Transfers tab: what has to go to which account in the chosen month and who transfers how much */
export function Konten({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const v = zusammenstellen(ui);
	const { pv } = v;
	const einnahmen = v.r.ein + v.r.pausch + v.r.korr;
	const monat = monthLong(v.mi);
	function zuDenRuecklagen() {
		tun.zeige({ rlJahr: yearOf(v.mi) });
		tun.ansicht('ruecklagen');
	}
	return (
		<>
			<p className="ue-intro">
				{t`Was im ${monat} auf welches Konto muss. Grundlage sind deine Posten in der Planung: Bei jeder Ausgabe stellst du dort ein, von welchem Konto sie abgeht. Was übrig bleibt, geht aufs Sparkonto.`}
			</p>
			{v.gf && (
				<section className="ue-block sa-gf">
					<div className="ue-head">
						<h2>{t`Wohin das Geld im ${monat} fließt`}</h2>
						<p>
							{v.gf.satz} {mitFinger() ? t`Tippe auf ein Konto oder einen Strom, um die Beträge zu sehen.` : t`Fahr auf ein Konto oder einen Strom, um die Beträge zu sehen.`}
						</p>
					</div>
					<div className="sa-gf-rahmen">
						<GeldflussDiagramm ui={ui} label={`${t`Geldfluss im ${monat}.`} ${v.gf.satz}`} />
					</div>
					<p className="sa-gf-schieben faint">{t`Seitlich schieben, um alles zu sehen.`}</p>
				</section>
			)}
			<section className="panel ue-ein">
				<div className="ue-ein-head">
					<span>{t`Einnahmen im ${monat}`}</span>
					<b>{eurC(einnahmen)}</b>
				</div>
				<Liste items={v.ein} />
				{v.r.pausch !== 0 && <p className="ue-sub">{t`Pauschaler Überschuss ${eurC(v.r.pausch, { sign: true })}`}</p>}
				{v.r.korr !== 0 && <p className="ue-sub">{t`Korrektur ${eurC(v.r.korr, { sign: true })}`}</p>}
			</section>

			{pv && (
				<section className="ue-block">
					<div className="ue-head">
						<h2>{t`Wer überweist wie viel`}</h2>
						<p>
							{t`Die gemeinsamen Ausgaben von ${eurC(pv.J)} teilt ihr im Verhältnis eurer Gehälter: ${ui.personName(1)} ${pct(pv.P[1].anteil * 100)}, ${ui.personName(2)} ${pct(pv.P[2].anteil * 100)}. So gibt jeder ${pc(pv.J, pv.E)} seines Gehalts für die gemeinsamen Konten. Das persönliche Geld bleibt bei jedem, der Rest geht aufs Sparkonto. Die Prozente hinter den Beträgen beziehen sich aufs eigene Gehalt. Was jeder vom persönlichen Geld privat fest bezahlt, kann er bei sich eintragen und sieht, was frei bleibt.`}
						</p>
					</div>
					<div className="ue-grid ue-pers">
						{v.personen.map((p) => (
							<PersonKarte key={p.w} ui={ui} p={p} mi={v.mi} />
						))}
					</div>
					{Math.abs(pv.ein0) >= 0.005 && (
						<p className="ue-check">{t`Gemeinsame Einnahmen ohne Person (${eurC(pv.ein0, { sign: true })}) gehen direkt aufs Sparkonto.`}</p>
					)}
				</section>
			)}

			<div className="ue-head">
				<h2>{t`Was auf jedem Konto ankommen muss`}</h2>
			</div>
			<div className="ue-grid">
				{v.konten.map((c) => (
					<section key={c.name} className={`panel ue-card ${c.name ? '' : 'ohne'}`}>
						<h3>{c.name ? anzeigeName(c.name) : t`Ohne Konto`}</h3>
						<div className="ue-sum">{eurC(c.g.sum)}</div>{' '}
						{c.name ? <Delta jetzt={c.g.sum} vorher={c.vorG} /> : <span className="ue-sub warn">{t`Diese Ausgaben haben noch kein Konto. Trag es in der Planung beim Posten ein.`}</span>}
						<Liste items={c.g.items} />
						{c.rlStand !== null && (
							<span className="ue-sub" style={{ marginTop: '6px' }}>
								{t`Stand Ende ${monat}:`} <b>{eurC(c.rlStand)}</b>.{' '}
								<button type="button" className="ue-link" onClick={zuDenRuecklagen}>
									{t`Zu den Rücklagen`}
								</button>
							</span>
						)}
					</section>
				))}
				<SparkontoKarte v={v} />
				{v.depot && <DepotKarte d={v.depot} />}
			</div>
			<p className="ue-check">
				{t`Probe: ${eurC(v.k.verteilt)} auf die Konten + ${eurC(v.k.aufsSpar)} aufs Sparkonto = ${eurC(einnahmen)} Einnahmen.`}
				{v.k.vomSparSum !== 0 && <> {t`Zusätzlich gehen ${eurC(v.k.vomSparSum)} vom Sparkonto ab.`}</>}
				{v.r.umb !== 0 && <> {t`Umbuchung mit dem Rücklagenkonto: ${eurC(v.r.umb, { sign: true })}.`}</>}
			</p>
		</>
	);
}

function Liste({ items, minus = false }: { items: KontoZahlung[]; minus?: boolean }) {
	return (
		<ul className="ue-items">
			{items.map((it, i) => (
				<li key={i} className={minus ? 'minus' : ''}>
					<span>
						{it.name}
						{it.r === 0 ? (
							<>
								{' '}
								<small>{t`einmalig`}</small>
							</>
						) : (
							it.r !== 1 && (
								<>
									{' '}
									<small>{t`${rhythmusLabel(it.r)}, diesen Monat fällig`}</small>
								</>
							)
						)}
					</span>
					<span>
						{minus ? '−' : ''}
						{eurC(it.betrag)}
					</span>
				</li>
			))}
		</ul>
	);
}

/** Does the standing order need adjusting compared with the previous month? */
function Delta({ jetzt, vorher }: { jetzt: number; vorher: number | null }) {
	if (vorher === null) return null;
	if (Math.abs(jetzt - vorher) < 0.005) return <span className="ue-sub">{t`Wie im Vormonat`}</span>;
	return <span className="ue-sub warn">{t`${eurC(jetzt - vorher, { sign: true })} zum Vormonat. Dauerauftrag anpassen.`}</span>;
}

/** Amount with its share of the person's own salary */
function Zeile({ name, betrag, cls, gehalt }: { name: string; betrag: number; cls: string; gehalt: number }) {
	return (
		<li className={cls}>
			<span>{name}</span>
			<span>
				{eurC(betrag)} <small>{pc(betrag, gehalt)}</small>
			</span>
		</li>
	);
}

/** A person's salary, transfers and personal money */
function PersonKarte({ ui, p, mi }: { ui: FpUi; p: Zahlen['personen'][number]; mi: number }) {
	const { x, xv } = p;
	return (
		<section className="panel ue-card">
			<h3>
				<button type="button" className="ue-name" title={t`Namen ändern`} aria-label={t`${p.name}, Namen ändern`} onClick={() => ui.tun.personUmbenennen(p.w)}>
					{p.name}
					<Zeichen name="edit" />
				</button>
			</h3>{' '}
			<span className="ue-sub">{t`Gehalt ${eurC(x.ein)}, das sind ${pct(x.anteil * 100)} eurer Gehälter`}</span>{' '}
			<div className="ue-sum">{eurC(x.ueberweist)}</div>{' '}
			<span className="ue-sub">{t`überweist insgesamt, ${pc(x.ueberweist, x.ein)} vom Gehalt`}</span>
			{xv &&
				(Math.abs(x.ueberweist - xv.ueberweist) < 0.005 ? (
					<span className="ue-sub">{t`Gesamtbetrag wie im Vormonat`}</span>
				) : (
					<span className="ue-sub warn">{t`Gesamtbetrag ${eurC(x.ueberweist - xv.ueberweist, { sign: true })} zum Vormonat. Daueraufträge anpassen.`}</span>
				))}{' '}
			{x.spar < -0.005 && <span className="ue-sub warn">{t`Das Gehalt reicht diesen Monat nicht für den eigenen Anteil.`}</span>}{' '}
			<ul className="ue-items">
				{p.keys.map((kt) => (
					<Zeile key={kt} name={kt ? anzeigeName(kt) : t`Ohne Konto`} betrag={x.konten.get(kt)!} cls="" gehalt={x.ein} />
				))}
				<Zeile name={anzeigeName(SPARKONTO)} betrag={x.spar} cls={x.spar < 0 ? 'minus' : ''} gehalt={x.ein} />
			</ul>
			<Privat ui={ui} p={p} mi={mi} />
		</section>
	);
}

/** Personal money, how much of it is privately committed, and what stays free */
function Privat({ ui, p, mi }: { ui: FpUi; p: Zahlen['personen'][number]; mi: number }) {
	const { tun } = ui;
	const { name } = p, who = p.w === 1 ? '1' : '2';
	const pg: PrivatGeld = p.pg;
	return (
		<div className="ue-privat">
			<div className="ue-zeile">
				<span>
					{t`Persönliches Geld`} <small>{t`bleibt bei ${name}`}</small>
				</span>
				<b>{eurC(pg.geld)}</b>
			</div>
			{p.x.eigene.length ? (
				<ul className="ue-items">
					{p.x.eigene.map((it, i) => (
						<Zeile key={i} name={it.name} betrag={it.betrag} cls="eigen" gehalt={p.x.ein} />
					))}
				</ul>
			) : (
				<span className="ue-sub">
					{t`${name} hat im ${monthLong(mi)} kein persönliches Geld.`}{' '}
					<button type="button" className="ue-link" onClick={() => tun.privatGeldPanel(who)}>
						{t`In der Planung anlegen`}
					</button>
				</span>
			)}{' '}
			{pg.zeilen.length > 0 && (
				<>
					<span className="ue-sub" style={{ marginTop: '6px' }}>
						{t`Davon fest verplant:`}
					</span>
					<ul className="ue-items">
						{pg.zeilen.map((z) => (
							<li key={z.id} className="ue-klick">
								<button type="button" title={t`Bearbeiten`} onClick={() => tun.privatPanel(ui.App.data!.privat!.find((x) => x.id === z.id)!, who)}>
									<span>
										{z.name}
										{z.rhythmus !== 1 && (
											<>
												{' '}
												<small>
													{eurC(z.betrag)} {rhythmusLabel(z.rhythmus)}
												</small>
											</>
										)}
									</span>
									<span>−{eurC(z.monatlich)}</span>
								</button>
							</li>
						))}
					</ul>
				</>
			)}{' '}
			<button type="button" className="ue-link ue-add" onClick={() => tun.privatPanel(null, who)}>
				<Zeichen name="plus" />
				<span>{t`Private Ausgabe`}</span>
			</button>{' '}
			{pg.zeilen.length > 0 && (
				<>
					<div className={`ue-zeile ue-frei ${pg.frei < -0.005 ? 'neg' : ''}`}>
						<span>{t`Frei zum Ausgeben`}</span>
						<b>{eurC(pg.frei)}</b>
					</div>
					{pg.frei < -0.005 ? (
						<span className="ue-sub warn">{t`Die privaten Ausgaben sind höher als das persönliche Geld.`}</span>
					) : (
						pg.zeilen.some((z) => z.rhythmus !== 1) && <span className="ue-sub">{t`Seltenere Ausgaben stehen mit ihrem Anteil je Monat da: So viel legt ${name} jeden Monat dafür zur Seite.`}</span>
					)}
				</>
			)}
		</div>
	);
}

/** What is left over and what is paid from the savings account */
function SparkontoKarte({ v }: { v: Zahlen }) {
	const { k, r } = v;
	const spar = eurC(v.depot?.spar), gesamt = eurC(r.saldo);
	return (
		<section className="panel ue-card spar">
			<h3>{anzeigeName(SPARKONTO)}</h3>
			<div className={`ue-sum ${k.aufsSpar < 0 ? 'neg' : ''}`}>{eurC(k.aufsSpar)}</div>{' '}
			{k.aufsSpar < 0 ? (
				<span className="ue-sub warn">{t`Die Einnahmen reichen diesen Monat nicht. Der Rest kommt vom Sparkonto.`}</span>
			) : (
				<Delta jetzt={k.aufsSpar} vorher={v.vor ? v.vor.aufsSpar : null} />
			)}{' '}
			<span className="ue-sub">{t`Der Rest der Einnahmen. Das ist dein Überschuss für diesen Monat.`}</span>{' '}
			{k.vomSpar.length > 0 && (
				<>
					<span className="ue-sub" style={{ marginTop: '6px' }}>
						{t`Vom Sparkonto bezahlt:`}
					</span>
					<Liste items={k.vomSpar} minus />
				</>
			)}{' '}
			{r.umb !== 0 && (
				<span className="ue-sub" style={{ marginTop: '6px' }}>
					{r.umb > 0 ? t`Vom Rücklagenkonto zurück:` : t`Ans Rücklagenkonto umgebucht:`} <b>{eurC(r.umb, { sign: true })}</b>
				</span>
			)}{' '}
			{v.depot ? (
				<span className="ue-sub">
					<Trans>
						Sparkonto am Monatsende laut Plan: <b>{spar}</b>, mit Depot <b>{gesamt}</b>
					</Trans>
				</span>
			) : (
				<span className="ue-sub">
					{t`Kapital am Monatsende laut Plan:`} <b>{gesamt}</b>
				</span>
			)}
		</section>
	);
}

/** What goes into the investment account this month and why */
function DepotKarte({ d }: { d: NonNullable<Zahlen['depot']> }) {
	return (
		<section className="panel ue-card spar">
			<h3>{t`Depot`}</h3>
			<div className="ue-sum">{eurC(d.zu)}</div> <Delta jetzt={d.zu} vorher={d.vor} />{' '}
			<span className="ue-sub">
				{d.fest ? t`Eigener Betrag für diesen Monat, eingetragen unter „Monat für Monat“.` : d.anteil > 0 ? t`${pctSatz(d.anteil)} der Sparrate, vom Sparkonto.` : t`Laut Plan geht diesen Monat nichts ins Depot.`}
				{d.zu < 0 && <> {t`Das Geld geht zurück aufs Sparkonto.`}</>}
			</span>{' '}
			{d.bleibt > 0.005 && (
				<span className="ue-sub">{t`Der Notgroschen (${eur(d.boden)}) ist noch nicht voll: ${eurC(d.bleibt)} bleiben auf dem Sparkonto.`}</span>
			)}{' '}
			{d.verkauf > 0.005 &&
				(d.halten ? (
					<span className="ue-sub">{t`Das Sparkonto wird nicht angetastet: ${eurC(d.verkauf)} kommen aus dem Depot.`}</span>
				) : (
					<span className="ue-sub warn">{t`Das Sparkonto reicht nicht: ${eurC(d.verkauf)} kommen aus dem Depot.`}</span>
				))}{' '}
			<span className="ue-sub">
				{t`Stand am Monatsende laut Plan:`} <b>{eurC(d.stand)}</b>
			</span>
		</section>
	);
}
