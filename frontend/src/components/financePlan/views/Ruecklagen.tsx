import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { MONATE, MON_KURZ, NF0, clamp, eur, eurC, idxToYm, monthLong, monthShort, nowIdx, sum, yearOf, ymToIdx } from '$lib/financePlan/format';
import { SPAR, buchungArt, heuteDatum, rhythmusLabel, type Buchung } from '$lib/financePlan/model';
import { anzeigeName } from '$lib/financePlan/namen';
import { rlJahr, type RlJahr, type TopfJahr } from '$lib/financePlan/ruecklagen';
import { buchungPasst } from '$lib/financePlan/suche';
import { RuecklagenDiagramm } from '../diagramme/Ruecklagen';
import { Rosette } from '../Rosette';
import type { FpApp, FpUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { nebenKnoepfen } from './zeile';

/** „35 € monatlich · ab März · Reisen“ */
function topfMeta(ui: FpUi, x: TopfJahr, y: number): string {
	const topf = x.t, p = topf.p;
	if (!p) return t`Fehlt in diesem Szenario`;
	if (!topf.plan) return p.konto ? t`Kein Topf mehr: Konto ist jetzt „${anzeigeName(p.konto)}“` : t`Kein Topf mehr: Konto ist jetzt „ohne“`;
	const parts: string[] = [];
	if (x.letzteRate) parts.push(`${eurC(x.letzteRate)} ${rhythmusLabel(p.rhythmus)}`);
	else if (!p.aktiv) parts.push(t`ausgeschaltet`);
	const s = ymToIdx(p.start), e = p.ende ? ymToIdx(p.ende) : null;
	if (s > Math.max(y * 12, ui.App.rl!.first) && s <= y * 12 + 11) parts.push(t`ab ${MONATE[s % 12]}`);
	if (e !== null && e < y * 12) parts.push(t`keine Sparrate mehr seit ${monthShort(e + 1)}`);
	else if (e !== null && e < y * 12 + 11) parts.push(t({ message: `bis ${MONATE[e % 12]}`, context: 'savings into a pot' }));
	if (p.kategorie) parts.push(anzeigeName(p.kategorie));
	return parts.join(' · ');
}

function karte(ui: FpUi, x: TopfJahr, J: RlJahr) {
	const ph = ui.rlPhase(J.y);
	const frac = x.budget > 0 ? clamp(x.verbraucht / x.budget, 0, 1) : x.verbraucht > 0 ? 1 : 0;
	const umb = x.umbIn - x.umbOut;
	return {
		ph,
		minus: x.ende < -0.005,
		over: x.verbraucht > x.budget + 0.005,
		frac,
		anzahl: J.buch.filter((b) => b.von === x.t.id || b.nach === x.t.id).length,
		lab: ph === 'vergangen' ? [t`Übertrag`, t`Ausgegeben`, t`Übrig Ende ${J.y}`] : ph === 'jetzt' ? [t`Jetzt im Topf`, t`Ausgegeben`, t`Für ${J.y} übrig`] : [t`Übertrag`, t`Geplant`, t`Für ${J.y} übrig`],
		v1: ph === 'jetzt' ? x.jetzt : x.uebertrag,
		extra: [x.ein >= 0.005 ? t`Einzahlungen ${eur(x.ein, { sign: true })}` : '', Math.abs(umb) >= 0.005 ? t`umgebucht ${eur(umb, { sign: true })}` : ''].filter(Boolean).join(' · '),
		aufnehmen: !x.t.plan && !x.t.p && ui.topfSzenarien(x.t.id).length > 0,
	};
}

function zeile(ui: FpUi, b: Buchung, filterId: string) {
	const art = buchungArt(b);
	const [, m, d] = b.datum.split('-').map(Number);
	let titel: string, sub: string, sign: number;
	if (art === 'ausgabe') {
		titel = b.text || t`Ausgabe`;
		sub = ui.topfName(b.von);
		sign = -1;
	} else if (art === 'einzahlung') {
		titel = b.text || t`Einzahlung`;
		sub = t`Einzahlung in ${ui.topfName(b.nach)}`;
		sign = 1;
	} else {
		const von = ui.topfName(b.von), nach = ui.topfName(b.nach);
		titel = b.text || t`Umbuchung`;
		sub = b.text ? t`Umbuchung: ${von} → ${nach}` : `${von} → ${nach}`;
		sign = filterId ? (b.nach === filterId ? 1 : -1) : b.von === SPAR ? 1 : b.nach === SPAR ? -1 : 0;
	}
	return { when: t`${d}. ${MON_KURZ[m - 1]}`, titel, sub, sign, geplant: b.datum > heuteDatum() };
}

function zusammenstellen(ui: FpUi) {
	const { App } = ui, R = App.rl!;
	if (!R.toepfe.size) return null;
	const { y, y0, y1 } = ui.rlJahrAuswahl();
	const J = rlJahr(R, y);
	const ni = nowIdx();

	const ausB = J.buch.filter((b) => buchungArt(b) === 'ausgabe');
	const heute = heuteDatum();

	// Does the account suffice in every month? If not, transfer from the savings account into the lowest pot
	let knapp = null;
	if (J.min && J.min.v < -0.5) {
		const k = J.min.mi - R.first;
		let tief = null;
		for (const topf of R.toepfe.values()) if (!tief || topf.bal[k] < tief.bal[k]) tief = topf;
		knapp = { mi: J.min.mi, v: J.min.v, topf: tief ? tief.id : '' };
	}

	const sichtbar = J.toepfe.filter((x) => x.aktiv);
	const f = R.toepfe.has(App.rlFilter) ? App.rlFilter : ''; // the pot may no longer exist
	const ny = yearOf(ni);
	const jahre: RlJahr[] = [];
	for (let jy = y0; jy <= y1; jy++) jahre.push(rlJahr(R, jy));
	return {
		R,
		y,
		J,
		g: J.ges,
		ausB,
		geplant: sum(ausB.filter((b) => b.datum > heute), (b) => b.betrag),
		knapp,
		sichtbar,
		spaeter: J.toepfe.filter((x) => !x.aktiv && x.t.plan && x.t.p && (ymToIdx(x.t.p.start) > y * 12 + 11 || !x.t.p.aktiv)),
		proMonat: sum(sichtbar.filter((x) => x.t.plan && x.t.p && +x.t.p.rhythmus > 0), (x) => x.letzteRate / +x.t.p!.rhythmus),
		imMinus: sichtbar.filter((x) => x.ende < -0.5),
		f,
		liste: J.buch.filter((b) => (!f || b.von === f || b.nach === f) && buchungPasst(b, App.rlSuche, App.rlArt, ui.topfName)).sort((a, b) => b.datum.localeCompare(a.datum) || 0),
		// Search or type set: then the notice applies to all filters together
		suche: !!(App.rlSuche.trim() || App.rlArt),
		ny,
		jahre,
		hasUmb: jahre.some((x) => Math.abs(x.ges.spar) >= 0.5),
	};
}

type Zahlen = NonNullable<ReturnType<typeof zusammenstellen>>;

/** Above the course: what the large number refers to */
function titel(ui: FpUi, y: number): string {
	const ph = ui.rlPhase(y);
	if (ph === 'vergangen') return t`Rücklagenkonto, Stand Ende ${y}`;
	return ph === 'jetzt' ? t`Rücklagenkonto, für ${y} noch verfügbar` : t`Rücklagenkonto, für ${y} verfügbar`;
}

/** The sentence below the large number */
function Kontostand({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { g, y } = v, ph = ui.rlPhase(y), hinein = eur(g.rate + g.ein), vorjahr = y - 1;
	return (
		<p className="hero-sub">
			{ph === 'vergangen' ? (
				<Trans>
					Im Jahr {y} kamen <b>{hinein}</b> hinein, ausgegeben wurden <b>{eur(g.aus)}</b>.
				</Trans>
			) : ph === 'jetzt' ? (
				<>
					<Trans>
						Jetzt auf dem Konto: <b>{eur(g.jetzt)}</b> (Ende {MONATE[nowIdx() % 12]}).
					</Trans>
					{g.rateRest >= 0.5 && (
						<>
							{' '}
							<Trans>
								Bis Dezember kommen noch <b>{eur(g.rateRest)}</b> über die Daueraufträge dazu.
							</Trans>
						</>
					)}
				</>
			) : g.aus >= 0.5 ? (
				<Trans>
					Übertrag aus {vorjahr} <b>{eur(g.uebertrag)}</b> plus <b>{hinein}</b> Sparraten, abzüglich <b>{eur(g.aus)}</b> schon eingeplanter Ausgaben.
				</Trans>
			) : (
				<Trans>
					Übertrag aus {vorjahr} <b>{eur(g.uebertrag)}</b> plus <b>{hinein}</b> Sparraten.
				</Trans>
			)}
			{Math.abs(g.spar) >= 0.5 && (
				<>
					{' '}
					{g.spar > 0 ? (
						<Trans>
							Vom Sparkonto geholt: <b>{eur(g.spar)}</b>.
						</Trans>
					) : (
						<Trans>
							Ans Sparkonto abgegeben: <b>{eur(-g.spar)}</b>.
						</Trans>
					)}
				</>
			)}
		</p>
	);
}

/* Reserves tab: balance of the reserve account, pots, bookings and years */
export function Ruecklagen({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const v = zusammenstellen(ui);
	if (!v) {
		return (
			<section className="block" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
				<h2>{t`Noch kein Rücklagenkonto`}</h2>
				<p className="muted" style={{ margin: '10px 0 18px', maxWidth: '66ch' }}>
					{t`Das Rücklagenkonto sammelt Geld für unregelmäßige Ausgaben wie Urlaub, Geschenke oder Reparaturen. Jeder Zweck ist ein Topf mit einer Sparrate. Hier tragt ihr dann ein, was ihr aus den Töpfen bezahlt, und seht, wie viel für das Jahr noch übrig ist.`}
				</p>
				<button className="btn primary" onClick={() => tun.postenPanel(null, { topf: true })}>
					<Zeichen name="plus" /> {t`Ersten Topf anlegen`}
				</button>
			</section>
		);
	}
	const { g, y } = v;
	return (
		<>
			<p className="ue-intro">
				{t`Jeder Posten mit dem Konto „Rücklagenkonto“ ist hier ein Topf. Seine Sparrate zählt in der Planung schon als Ausgabe, deshalb gehört dieses Geld nicht zum Kapital. Tragt hier ein, was ihr aus den Töpfen bezahlt. Ein Topf darf ins Minus gehen, solange das Konto insgesamt reicht.`}
			</p>
			<section className="hero rl-hero" aria-labelledby="rlLabel">
				<Rosette />
				<div className="hero-head">
					<div>
						<p className="hero-label" id="rlLabel">
							{titel(ui, y)}
						</p>
						<p className={`hero-value ${g.ende < -0.5 ? 'negative' : ''}`}>{eur(g.ende)}</p>
						<Kontostand ui={ui} v={v} />
					</div>
					<div className="legend">
						<span>
							<i style={{ background: 'var(--rl)' }} />
							{t`Stand am Monatsende`}
						</span>
						<span>
							<i className="dash rl" />
							{t`Plan`}
						</span>
						<span>
							<i className="dotm" style={{ background: 'var(--out)' }} />
							{t`Monat mit Ausgaben`}
						</span>
					</div>
				</div>
				<RuecklagenDiagramm ui={ui} label={t`Verlauf des Rücklagenkontos. Mit den Pfeiltasten durch die Monate gehen.`} />
			</section>
			<section className="stats" aria-label={t`Rücklagenkonto ${y}`}>
				<div className="stat">
					<p className="stat-label">{t`Übertrag aus ${y - 1}`}</p>
					<p className={`stat-value ${g.uebertrag < -0.5 ? 'neg' : ''}`}>{eur(g.uebertrag)}</p>
					<p className="stat-sub">{y * 12 < v.R.first ? t`der Plan beginnt im ${monthLong(v.R.first)}` : t`Stand am 1. Januar ${y}`}</p>
				</div>
				<div className="stat">
					<p className="stat-label">{t`Einzahlungen ${y}`}</p>
					<p className="stat-value">{eur(g.rate + g.ein)}</p>
					<p className="stat-sub">
						{g.rate >= 0.5 ? (g.ein >= 0.5 ? t`per Dauerauftrag, dazu ${eur(g.ein)} von außen` : t`per Dauerauftrag`) : g.ein >= 0.5 ? t`von außen eingezahlt` : t({ message: 'keine', context: 'deposits' })}
					</p>
				</div>
				<div className="stat">
					<p className="stat-label">{t`Ausgaben ${y}`}</p>
					<p className="stat-value">{g.aus >= 0.5 ? '−' + eur(g.aus) : eur(0)}</p>
					<p className="stat-sub">
						{!v.ausB.length
							? t`noch nichts eingetragen`
							: v.geplant >= 0.5
								? plural(v.ausB.length, { one: `# Buchung, davon ${eur(v.geplant)} geplant`, other: `# Buchungen, davon ${eur(v.geplant)} geplant` })
								: plural(v.ausB.length, { one: '# Buchung', other: '# Buchungen' })}
					</p>
				</div>
				<div className="stat">
					<p className="stat-label">{t`Mit dem Sparkonto`}</p>
					<p className="stat-value">{eur(g.spar, { sign: true })}</p>
					<p className="stat-sub">{g.spar > 0.5 ? t`vom Sparkonto geholt` : g.spar < -0.5 ? t`ans Sparkonto abgegeben` : t`keine Umbuchungen in ${y}`}</p>
				</div>
			</section>
			{v.knapp && <Knapp ui={ui} {...v.knapp} />}
			<Toepfe ui={ui} v={v} />
			<div className="grid-2">
				<Buchungen ui={ui} v={v} />
				<UeberDieJahre ui={ui} v={v} />
			</div>
		</>
	);
}

/** The account does not suffice in some month: transfer from the savings account beforehand */
function Knapp({ ui, mi, v, topf }: { ui: FpUi; mi: number; v: number; topf: string }) {
	return (
		<div className="notice rl-notice" role="alert">
			<p>
				<Trans>
					<b>Im {monthLong(mi)} reicht das Rücklagenkonto nicht.</b> Der Stand liegt dann bei {eur(v)}, weil die Ausgaben schneller kommen als die Sparraten. Holt den Betrag vorher vom Sparkonto.
				</Trans>
			</p>
			<button className="btn sm primary" onClick={() => ui.tun.buchungPanel(null, { art: 'umbuchung', von: SPAR, topf, betrag: Math.ceil(-v), datum: `${idxToYm(mi)}-01` })}>
				<Zeichen name="swap" /> {t`Vom Sparkonto umbuchen`}
			</button>
		</div>
	);
}

function Toepfe({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { tun } = ui;
	const { g, y } = v;
	const imMinus = v.imMinus.map((x) => t`„${x.t.name}“`).join(', ');
	return (
		<section className="block">
			<div className="block-head">
				<h2>{t`Töpfe`}</h2>
				<p>
					{v.proMonat >= 0.5
						? plural(v.sichtbar.length, { one: `# Topf, zusammen ${eurC(v.proMonat)} Sparrate im Monat`, other: `# Töpfe, zusammen ${eurC(v.proMonat)} Sparrate im Monat` })
						: plural(v.sichtbar.length, { one: '# Topf', other: '# Töpfe' })}
				</p>
				<button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => tun.postenPanel(null, { topf: true })}>
					<Zeichen name="plus" /> {t`Topf hinzufügen`}
				</button>
			</div>
			{v.imMinus.length > 0 && g.ende >= -0.5 && (
				<p className="rl-hinweis">
					{plural(v.imMinus.length, { one: `${imMinus} liegt im Minus.`, other: `${imMinus} liegen im Minus.` })}{' '}
					{ui.rlPhase(y) === 'vergangen'
						? t`Das geht in Ordnung: Das Konto hat insgesamt Ende ${y} noch ${eur(g.ende)}, der Betrag kommt rechnerisch aus den anderen Töpfen.`
						: t`Das geht in Ordnung: Das Konto hat insgesamt für ${y} noch ${eur(g.ende)}, der Betrag kommt rechnerisch aus den anderen Töpfen.`}{' '}
					{t`Wer es genau mag, gleicht es mit „Umbuchen“ aus.`}
				</p>
			)}
			{v.sichtbar.length ? (
				<div className="rl-grid">
					{v.sichtbar.map((x) => (
						<TopfKarte key={x.t.id} ui={ui} x={x} J={v.J} />
					))}
				</div>
			) : (
				<p className="empty-note">{t`In ${y} ist in keinem Topf Geld.`}</p>
			)}
			{v.spaeter.length > 0 && (
				<p className="rl-later">
					<span>{t`Noch ohne Geld:`}</span>{' '}
					{v.spaeter.map((x) => {
						const p = x.t.p!;
						return (
							<button key={x.t.id} type="button" className="rl-chip" onClick={() => tun.postenPanel(p, { topf: true })}>
								{x.t.name} <small>{p.aktiv ? t`ab ${monthShort(ymToIdx(p.start))}, ${eur(p.betrag)} ${rhythmusLabel(p.rhythmus)}` : t`ausgeschaltet`}</small>
							</button>
						);
					})}
				</p>
			)}
		</section>
	);
}

/** A pot in the chosen year: budget, how much of it is gone, and buttons for booking */
function TopfKarte({ ui, x, J }: { ui: FpUi; x: TopfJahr; J: RlJahr }) {
	const { tun } = ui;
	const k = karte(ui, x, J);
	const topf = x.t;
	const anteil = NF0.format(k.frac * 100);
	return (
		<article className={`panel rl-card ${k.minus ? 'minus' : ''} ${topf.plan ? '' : 'orphan'}`}>
			<div className="rl-card-head">
				<div className="rl-card-title">
					<h3>{topf.name}</h3>
					<p className="rl-meta">{topfMeta(ui, x, J.y)}</p>
				</div>{' '}
				{topf.plan ? (
					<button className="icon-btn sm" title={t`Topf bearbeiten, umbenennen oder auflösen`} aria-label={t`${topf.name} bearbeiten`} onClick={() => tun.postenPanel(topf.p, { topf: true })}>
						<Zeichen name="edit" />
					</button>
				) : (
					k.aufnehmen && (
						<button className="btn sm" title={t`Topf mit seiner Sparrate aus einem anderen Szenario übernehmen`} onClick={() => tun.topfAufnehmen(topf.id)}>
							<Zeichen name="plus" /> {t`Hier aufnehmen`}
						</button>
					)
				)}
			</div>
			<div className={`rl-bar ${k.over ? 'over' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(k.frac * 100)} aria-label={t`${topf.name}: ${anteil} Prozent verbraucht`}>
				<span style={{ width: `${(k.frac * 100).toFixed(1)}%` }} />
			</div>
			<p className="rl-of">
				<span>{k.over ? t`${eur(x.verbraucht - x.budget)} überzogen` : k.ph === 'zukunft' ? t`${anteil} % verplant` : t`${anteil} % verbraucht`}</span>
				<span>{t`Budget ${J.y}: ${eur(x.budget)}`}</span>
			</p>
			<div className="rl-nums">
				<div>
					<span>{k.lab[0]}</span>
					<b className={k.v1 < -0.005 ? 'neg' : ''}>{eur(k.v1)}</b>
				</div>
				<div>
					<span>{k.lab[1]}</span>
					<b>{eur(x.aus)}</b>
				</div>
				<div className={`rl-rest ${k.minus ? 'neg' : ''}`}>
					<span>{k.lab[2]}</span>
					<b>{eur(x.ende)}</b>
				</div>
			</div>
			{k.extra && <p className="rl-meta">{k.extra}</p>}
			<div className="rl-card-actions">
				<button className="btn sm" onClick={() => tun.buchungPanel(null, { art: 'ausgabe', topf: topf.id })}>
					<Zeichen name="plus" /> {t`Ausgabe`}
				</button>
				<button className="btn sm quiet" onClick={() => tun.buchungPanel(null, { art: 'umbuchung', topf: topf.id })}>
					<Zeichen name="swap" /> {t`Umbuchen`}
				</button>
				{k.anzahl > 0 && (
					<button className="btn sm quiet rl-count" onClick={() => tun.rlFilter(topf.id)}>
						{plural(k.anzahl, { one: '# Buchung', other: '# Buchungen' })}
					</button>
				)}
			</div>
		</article>
	);
}

function Buchungen({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { tun } = ui;
	const { y } = v;
	const { rlSuche, rlArt } = ui.App;
	const topf = v.f && ui.topfName(v.f);
	return (
		<section className="block" id="rlBuchungen">
			<div className="block-head">
				<h2>{t`Buchungen ${y}`}</h2>
				<div className="rl-head-actions">
					<input
						className="input rl-filter sa-rl-q"
						type="search"
						value={rlSuche}
						onChange={(e) => tun.zeige({ rlSuche: e.target.value })}
						placeholder={t`Suchen`}
						aria-label={t`Buchungen durchsuchen`}
						autoComplete="off"
						enterKeyHint="search"
					/>
					<select className="input rl-filter" aria-label={t`Art der Buchung`} value={rlArt} onChange={(e) => tun.zeige({ rlArt: e.target.value as FpApp['rlArt'] })}>
						<option value="">{t`Alle Arten`}</option>
						<option value="ausgabe">{t`Ausgaben`}</option>
						<option value="einzahlung">{t`Einzahlungen`}</option>
						<option value="umbuchung">{t`Umbuchungen`}</option>
					</select>
					<select className="input rl-filter" aria-label={t`Buchungen nach Topf filtern`} value={v.f} onChange={(e) => tun.zeige({ rlFilter: e.target.value })}>
						<option value="">{t`Alle Töpfe`}</option>
						{[...v.R.toepfe.values()].map((topf) => (
							<option key={topf.id} value={topf.id}>
								{topf.name}
							</option>
						))}
					</select>
					<button className="btn sm quiet" onClick={() => tun.buchungPanel(null, { art: 'einzahlung' })}>
						<Zeichen name="plus" /> {t`Einzahlung`}
					</button>
				</div>
			</div>
			{v.liste.length ? (
				<>
					<ul className="rl-journal">
						{v.liste.map((b) => (
							<BuchungZeile key={b.id} ui={ui} b={b} filterId={v.f} />
						))}
					</ul>
					{v.suche ? (
						<p className="faint" style={{ fontSize: '13px', marginTop: '10px' }}>
							{v.f
								? plural(v.liste.length, { one: `# Buchung passt in „${topf}“.`, other: `# Buchungen passen in „${topf}“.` })
								: plural(v.liste.length, { one: '# Buchung passt.', other: '# Buchungen passen.' })}{' '}
							<AlleZeigen ui={ui} />
						</p>
					) : (
						v.f && (
							<p className="faint" style={{ fontSize: '13px', marginTop: '10px' }}>
								{t`Nur „${topf}“.`} <OhneTopf ui={ui} />
							</p>
						)
					)}
				</>
			) : (
				<p className="empty-note">
					{v.suche ? (
						<>
							{v.f ? t`In ${y} passt keine Buchung in „${topf}“.` : t`In ${y} passt keine Buchung.`} <AlleZeigen ui={ui} />
						</>
					) : v.f ? (
						<>
							{t`Für „${topf}“ gibt es in ${y} noch keine Buchungen.`} <OhneTopf ui={ui} />
						</>
					) : (
						t`In ${y} ist noch nichts eingetragen. Wenn ihr etwas vom Rücklagenkonto bezahlt, tragt es mit „Ausgabe eintragen“ ein. Auch geplante Ausgaben gehen, etwa der Urlaub im Sommer.`
					)}
				</p>
			)}
		</section>
	);
}

/** Reset search, type and pot */
function AlleZeigen({ ui }: { ui: FpUi }) {
	return (
		<button className="btn sm quiet" onClick={() => ui.tun.zeige({ rlSuche: '', rlArt: '', rlFilter: '' })}>
			{t`Alle zeigen`}
		</button>
	);
}

/** Reset only the pot */
function OhneTopf({ ui }: { ui: FpUi }) {
	return (
		<button className="btn sm quiet" onClick={() => ui.tun.rlFilter('')}>
			{t`Alle zeigen`}
		</button>
	);
}

function BuchungZeile({ ui, b, filterId }: { ui: FpUi; b: Buchung; filterId: string }) {
	const { tun } = ui;
	const z = zeile(ui, b, filterId);
	return (
		// With the keyboard, the search (⌘K) opens a booking
		// eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
		<li className="rl-row" onClick={nebenKnoepfen(() => tun.buchungPanel(b))}>
			<span className="when">{z.when}</span>{' '}
			<span className="what">
				<b>{z.titel}</b>
				<small>
					{z.sub}
					{z.geplant && (
						<>
							{' '}
							<span className="badge">{t`geplant`}</span>
						</>
					)}
				</small>
			</span>{' '}
			<span className={`amt ${z.sign > 0 ? 'plus' : z.sign < 0 ? 'minus' : ''}`}>
				{z.sign > 0 ? '+' : z.sign < 0 ? '−' : ''}
				{eurC(b.betrag)}
			</span>{' '}
			<span className="ri-actions">
				<button className="icon-btn sm" title={t`Kopie anlegen`} aria-label={t`${z.titel} kopieren`} onClick={() => tun.buchungDuplizieren(b.id)}>
					<Zeichen name="copy" />
				</button>
				<button className="icon-btn sm danger" title={t`Löschen`} aria-label={t`${z.titel} löschen`} onClick={() => tun.buchungLoeschen(b.id)}>
					<Zeichen name="trash" />
				</button>
			</span>
		</li>
	);
}

function UeberDieJahre({ ui, v }: { ui: FpUi; v: Zahlen }) {
	return (
		<section className="block">
			<div className="block-head">
				<h2>{t`Über die Jahre`}</h2>
			</div>
			<div className="table-wrap">
				<table className="data rl-years">
					<thead>
						<tr>
							<th>{t`Jahr`}</th>
							<th>{t`Eingezahlt`}</th>
							<th>{t`Ausgegeben`}</th>
							{v.hasUmb && <th>{t`Sparkonto`}</th>}
							<th>{t`Stand Ende`}</th>
						</tr>
					</thead>
					<tbody>
						{v.jahre.map((J) => {
							const g = J.ges;
							return (
								// With the keyboard, the arrows above the tab change the year
								<tr key={J.y} className={J.y === v.y ? 'sel' : ''} title={t`${J.y} oben anzeigen`} onClick={() => ui.tun.zeige({ rlJahr: J.y })}>
									<td>
										{J.y}
										{J.y >= v.ny && (
											<>
												{' '}
												<span className="faint">{t`Plan`}</span>
											</>
										)}
									</td>
									<td>{eur(g.rate + g.ein)}</td>
									<td>{g.aus >= 0.5 ? '−' + eur(g.aus) : eur(0)}</td>
									{v.hasUmb && <td>{eur(g.spar, { sign: true })}</td>}
									<td className={`strong ${g.ende < -0.5 ? 'balance-neg' : ''}`}>{eur(g.ende)}</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
			<p className="faint" style={{ fontSize: '13px', marginTop: '10px' }}>
				{t`„Plan“ heißt: mit allen Daueraufträgen bis Jahresende und den Buchungen, die schon eingetragen sind.`}
			</p>
		</section>
	);
}
