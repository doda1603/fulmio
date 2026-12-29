import { MONATE, MON_KURZ, NF0, clamp, eur, eurC, idxToYm, monthLong, monthShort, nowIdx, sum, yearOf, ymToIdx } from '$lib/financePlan/format';
import { RUECKLAGENKONTO, SPAR, buchungArt, heuteDatum, rhythmusLabel, type Buchung } from '$lib/financePlan/model';
import { rlJahr, type RlJahr, type TopfJahr } from '$lib/financePlan/ruecklagen';
import { buchungPasst } from '$lib/financePlan/suche';
import { RuecklagenDiagramm } from '../diagramme/Ruecklagen';
import { Rosette } from '../Rosette';
import type { FpApp, FpUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { nebenKnoepfen } from './zeile';

/** „35 € monatlich · ab März · Reisen“ */
function topfMeta(ui: FpUi, x: TopfJahr, y: number): string {
	const t = x.t, p = t.p;
	if (!t.plan || !p) return p ? `Kein Topf mehr: Konto ist jetzt „${p.konto || 'ohne'}“` : 'Fehlt in diesem Szenario';
	const parts: string[] = [];
	if (x.letzteRate) parts.push(`${eurC(x.letzteRate)} ${rhythmusLabel(p.rhythmus)}`);
	else if (!p.aktiv) parts.push('ausgeschaltet');
	const s = ymToIdx(p.start), e = p.ende ? ymToIdx(p.ende) : null;
	if (s > Math.max(y * 12, ui.App.rl!.first) && s <= y * 12 + 11) parts.push(`ab ${MONATE[s % 12]}`);
	if (e !== null && e < y * 12) parts.push(`keine Sparrate mehr seit ${monthShort(e + 1)}`);
	else if (e !== null && e < y * 12 + 11) parts.push(`bis ${MONATE[e % 12]}`);
	if (p.kategorie) parts.push(p.kategorie);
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
		lab: ph === 'vergangen' ? ['Übertrag', 'Ausgegeben', `Übrig Ende ${J.y}`] : ph === 'jetzt' ? ['Jetzt im Topf', 'Ausgegeben', `Für ${J.y} übrig`] : ['Übertrag', 'Geplant', `Für ${J.y} übrig`],
		v1: ph === 'jetzt' ? x.jetzt : x.uebertrag,
		extra: [x.ein >= 0.005 ? `Einzahlungen ${eur(x.ein, { sign: true })}` : '', Math.abs(umb) >= 0.005 ? `umgebucht ${eur(umb, { sign: true })}` : ''].filter(Boolean).join(' · '),
		aufnehmen: !x.t.plan && !x.t.p && ui.topfSzenarien(x.t.id).length > 0,
	};
}

function zeile(ui: FpUi, b: Buchung, filterId: string) {
	const art = buchungArt(b);
	const [, m, d] = b.datum.split('-').map(Number);
	let titel: string, sub: string, sign: number;
	if (art === 'ausgabe') {
		titel = b.text || 'Ausgabe';
		sub = ui.topfName(b.von);
		sign = -1;
	} else if (art === 'einzahlung') {
		titel = b.text || 'Einzahlung';
		sub = `Einzahlung in ${ui.topfName(b.nach)}`;
		sign = 1;
	} else {
		titel = b.text || 'Umbuchung';
		sub = `${b.text ? 'Umbuchung: ' : ''}${ui.topfName(b.von)} → ${ui.topfName(b.nach)}`;
		sign = filterId ? (b.nach === filterId ? 1 : -1) : b.von === SPAR ? 1 : b.nach === SPAR ? -1 : 0;
	}
	return { when: `${d}. ${MON_KURZ[m - 1]}`, titel, sub, sign, geplant: b.datum > heuteDatum() };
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
		for (const t of R.toepfe.values()) if (!tief || t.bal[k] < tief.bal[k]) tief = t;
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
	return `Rücklagenkonto, ${ph === 'vergangen' ? `Stand Ende ${y}` : ph === 'jetzt' ? `für ${y} noch verfügbar` : `für ${y} verfügbar`}`;
}

/** The sentence below the large number */
function Kontostand({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { g, y } = v, ph = ui.rlPhase(y), hinein = eur(g.rate + g.ein);
	return (
		<p className="hero-sub">
			{ph === 'vergangen' ? (
				<>
					Im Jahr {y} kamen <b>{hinein}</b> hinein, ausgegeben wurden <b>{eur(g.aus)}</b>.
				</>
			) : ph === 'jetzt' ? (
				<>
					Jetzt auf dem Konto: <b>{eur(g.jetzt)}</b> (Ende {MONATE[nowIdx() % 12]}).
					{g.rateRest >= 0.5 && (
						<>
							{' '}
							Bis Dezember kommen noch <b>{eur(g.rateRest)}</b> über die Daueraufträge dazu.
						</>
					)}
				</>
			) : (
				<>
					Übertrag aus {y - 1} <b>{eur(g.uebertrag)}</b> plus <b>{hinein}</b> Sparraten
					{g.aus >= 0.5 && (
						<>
							, abzüglich <b>{eur(g.aus)}</b> schon eingeplanter Ausgaben
						</>
					)}
					.
				</>
			)}
			{Math.abs(g.spar) >= 0.5 && (
				<>
					{' '}
					{g.spar > 0 ? 'Vom Sparkonto geholt' : 'Ans Sparkonto abgegeben'}: <b>{eur(Math.abs(g.spar))}</b>.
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
				<h2>Noch kein Rücklagenkonto</h2>
				<p className="muted" style={{ margin: '10px 0 18px', maxWidth: '66ch' }}>
					Das Rücklagenkonto sammelt Geld für unregelmäßige Ausgaben wie Urlaub, Geschenke oder Reparaturen. Jeder Zweck ist ein Topf mit einer Sparrate. Hier tragt ihr dann ein, was ihr aus den Töpfen bezahlt, und seht, wie viel für das Jahr noch übrig ist.
				</p>
				<button className="btn primary" onClick={() => tun.postenPanel(null, { topf: true })}>
					<Zeichen name="plus" /> Ersten Topf anlegen
				</button>
			</section>
		);
	}
	const { g, y } = v;
	return (
		<>
			<p className="ue-intro">
				Jeder Posten mit dem Konto „{RUECKLAGENKONTO}“ ist hier ein Topf. Seine Sparrate zählt in der Planung schon als Ausgabe, deshalb gehört dieses Geld nicht zum Kapital. Tragt hier ein, was ihr aus den Töpfen bezahlt. Ein Topf darf ins Minus gehen, solange das Konto insgesamt reicht.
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
							Stand am Monatsende
						</span>
						<span>
							<i className="dash rl" />
							Plan
						</span>
						<span>
							<i className="dotm" style={{ background: 'var(--out)' }} />
							Monat mit Ausgaben
						</span>
					</div>
				</div>
				<RuecklagenDiagramm ui={ui} label="Verlauf des Rücklagenkontos. Mit den Pfeiltasten durch die Monate gehen." />
			</section>
			<section className="stats" aria-label={`Rücklagenkonto ${y}`}>
				<div className="stat">
					<p className="stat-label">Übertrag aus {y - 1}</p>
					<p className={`stat-value ${g.uebertrag < -0.5 ? 'neg' : ''}`}>{eur(g.uebertrag)}</p>
					<p className="stat-sub">{y * 12 < v.R.first ? `der Plan beginnt im ${monthLong(v.R.first)}` : `Stand am 1. Januar ${y}`}</p>
				</div>
				<div className="stat">
					<p className="stat-label">Einzahlungen {y}</p>
					<p className="stat-value">{eur(g.rate + g.ein)}</p>
					<p className="stat-sub">{g.rate >= 0.5 ? `per Dauerauftrag${g.ein >= 0.5 ? `, dazu ${eur(g.ein)} von außen` : ''}` : g.ein >= 0.5 ? 'von außen eingezahlt' : 'keine'}</p>
				</div>
				<div className="stat">
					<p className="stat-label">Ausgaben {y}</p>
					<p className="stat-value">{g.aus >= 0.5 ? '−' + eur(g.aus) : eur(0)}</p>
					<p className="stat-sub">
						{v.ausB.length ? `${v.ausB.length} ${v.ausB.length === 1 ? 'Buchung' : 'Buchungen'}${v.geplant >= 0.5 ? `, davon ${eur(v.geplant)} geplant` : ''}` : 'noch nichts eingetragen'}
					</p>
				</div>
				<div className="stat">
					<p className="stat-label">Mit dem Sparkonto</p>
					<p className="stat-value">{eur(g.spar, { sign: true })}</p>
					<p className="stat-sub">{g.spar > 0.5 ? 'vom Sparkonto geholt' : g.spar < -0.5 ? 'ans Sparkonto abgegeben' : `keine Umbuchungen in ${y}`}</p>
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
				<b>Im {monthLong(mi)} reicht das Rücklagenkonto nicht.</b> Der Stand liegt dann bei {eur(v)}, weil die Ausgaben schneller kommen als die Sparraten. Holt den Betrag vorher vom Sparkonto.
			</p>
			<button className="btn sm primary" onClick={() => ui.tun.buchungPanel(null, { art: 'umbuchung', von: SPAR, topf, betrag: Math.ceil(-v), datum: `${idxToYm(mi)}-01` })}>
				<Zeichen name="swap" /> Vom Sparkonto umbuchen
			</button>
		</div>
	);
}

function Toepfe({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { tun } = ui;
	const { g, y } = v;
	return (
		<section className="block">
			<div className="block-head">
				<h2>Töpfe</h2>
				<p>
					{v.sichtbar.length} {v.sichtbar.length === 1 ? 'Topf' : 'Töpfe'}
					{v.proMonat >= 0.5 && `, zusammen ${eurC(v.proMonat)} Sparrate im Monat`}
				</p>
				<button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => tun.postenPanel(null, { topf: true })}>
					<Zeichen name="plus" /> Topf hinzufügen
				</button>
			</div>
			{v.imMinus.length > 0 && g.ende >= -0.5 && (
				<p className="rl-hinweis">
					{v.imMinus.map((x) => `„${x.t.name}“`).join(', ')} {v.imMinus.length === 1 ? 'liegt' : 'liegen'} im Minus. Das geht in Ordnung: Das Konto hat insgesamt {ui.rlRestText(g.ende, y)}, der Betrag kommt rechnerisch aus den anderen Töpfen. Wer es genau mag, gleicht es mit „Umbuchen“ aus.
				</p>
			)}
			{v.sichtbar.length ? (
				<div className="rl-grid">
					{v.sichtbar.map((x) => (
						<TopfKarte key={x.t.id} ui={ui} x={x} J={v.J} />
					))}
				</div>
			) : (
				<p className="empty-note">In {y} ist in keinem Topf Geld.</p>
			)}
			{v.spaeter.length > 0 && (
				<p className="rl-later">
					<span>Noch ohne Geld:</span>{' '}
					{v.spaeter.map((x) => {
						const p = x.t.p!;
						return (
							<button key={x.t.id} type="button" className="rl-chip" onClick={() => tun.postenPanel(p, { topf: true })}>
								{x.t.name} <small>{p.aktiv ? `ab ${monthShort(ymToIdx(p.start))}, ${eur(p.betrag)} ${rhythmusLabel(p.rhythmus)}` : 'ausgeschaltet'}</small>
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
	const { t } = x;
	return (
		<article className={`panel rl-card ${k.minus ? 'minus' : ''} ${t.plan ? '' : 'orphan'}`}>
			<div className="rl-card-head">
				<div className="rl-card-title">
					<h3>{t.name}</h3>
					<p className="rl-meta">{topfMeta(ui, x, J.y)}</p>
				</div>{' '}
				{t.plan ? (
					<button className="icon-btn sm" title="Topf bearbeiten, umbenennen oder auflösen" aria-label={`${t.name} bearbeiten`} onClick={() => tun.postenPanel(t.p, { topf: true })}>
						<Zeichen name="edit" />
					</button>
				) : (
					k.aufnehmen && (
						<button className="btn sm" title="Topf mit seiner Sparrate aus einem anderen Szenario übernehmen" onClick={() => tun.topfAufnehmen(t.id)}>
							<Zeichen name="plus" /> Hier aufnehmen
						</button>
					)
				)}
			</div>
			<div className={`rl-bar ${k.over ? 'over' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(k.frac * 100)} aria-label={`${t.name}: ${NF0.format(k.frac * 100)} Prozent verbraucht`}>
				<span style={{ width: `${(k.frac * 100).toFixed(1)}%` }} />
			</div>
			<p className="rl-of">
				<span>{k.over ? `${eur(x.verbraucht - x.budget)} überzogen` : `${NF0.format(k.frac * 100)} % ${k.ph === 'zukunft' ? 'verplant' : 'verbraucht'}`}</span>
				<span>
					Budget {J.y}: {eur(x.budget)}
				</span>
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
				<button className="btn sm" onClick={() => tun.buchungPanel(null, { art: 'ausgabe', topf: t.id })}>
					<Zeichen name="plus" /> Ausgabe
				</button>
				<button className="btn sm quiet" onClick={() => tun.buchungPanel(null, { art: 'umbuchung', topf: t.id })}>
					<Zeichen name="swap" /> Umbuchen
				</button>
				{k.anzahl > 0 && (
					<button className="btn sm quiet rl-count" onClick={() => tun.rlFilter(t.id)}>
						{k.anzahl} {k.anzahl === 1 ? 'Buchung' : 'Buchungen'}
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
	return (
		<section className="block" id="rlBuchungen">
			<div className="block-head">
				<h2>Buchungen {y}</h2>
				<div className="rl-head-actions">
					<input
						className="input rl-filter sa-rl-q"
						type="search"
						value={rlSuche}
						onChange={(e) => tun.zeige({ rlSuche: e.target.value })}
						placeholder="Suchen"
						aria-label="Buchungen durchsuchen"
						autoComplete="off"
						enterKeyHint="search"
					/>
					<select className="input rl-filter" aria-label="Art der Buchung" value={rlArt} onChange={(e) => tun.zeige({ rlArt: e.target.value as FpApp['rlArt'] })}>
						<option value="">Alle Arten</option>
						<option value="ausgabe">Ausgaben</option>
						<option value="einzahlung">Einzahlungen</option>
						<option value="umbuchung">Umbuchungen</option>
					</select>
					<select className="input rl-filter" aria-label="Buchungen nach Topf filtern" value={v.f} onChange={(e) => tun.zeige({ rlFilter: e.target.value })}>
						<option value="">Alle Töpfe</option>
						{[...v.R.toepfe.values()].map((t) => (
							<option key={t.id} value={t.id}>
								{t.name}
							</option>
						))}
					</select>
					<button className="btn sm quiet" onClick={() => tun.buchungPanel(null, { art: 'einzahlung' })}>
						<Zeichen name="plus" /> Einzahlung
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
							{v.liste.length} {v.liste.length === 1 ? 'Buchung passt' : 'Buchungen passen'}
							{v.f ? ` in „${ui.topfName(v.f)}“` : ''}. <AlleZeigen ui={ui} />
						</p>
					) : (
						v.f && (
							<p className="faint" style={{ fontSize: '13px', marginTop: '10px' }}>
								Nur „{ui.topfName(v.f)}“. <OhneTopf ui={ui} />
							</p>
						)
					)}
				</>
			) : (
				<p className="empty-note">
					{v.suche ? (
						<>
							In {y} passt keine Buchung{v.f ? ` in „${ui.topfName(v.f)}“` : ''}. <AlleZeigen ui={ui} />
						</>
					) : v.f ? (
						<>
							Für „{ui.topfName(v.f)}“ gibt es in {y} noch keine Buchungen. <OhneTopf ui={ui} />
						</>
					) : (
						`In ${y} ist noch nichts eingetragen. Wenn ihr etwas vom Rücklagenkonto bezahlt, tragt es mit „Ausgabe eintragen“ ein. Auch geplante Ausgaben gehen, etwa der Urlaub im Sommer.`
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
			Alle zeigen
		</button>
	);
}

/** Reset only the pot */
function OhneTopf({ ui }: { ui: FpUi }) {
	return (
		<button className="btn sm quiet" onClick={() => ui.tun.rlFilter('')}>
			Alle zeigen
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
							<span className="badge">geplant</span>
						</>
					)}
				</small>
			</span>{' '}
			<span className={`amt ${z.sign > 0 ? 'plus' : z.sign < 0 ? 'minus' : ''}`}>
				{z.sign > 0 ? '+' : z.sign < 0 ? '−' : ''}
				{eurC(b.betrag)}
			</span>{' '}
			<span className="ri-actions">
				<button className="icon-btn sm" title="Kopie anlegen" aria-label={`${z.titel} kopieren`} onClick={() => tun.buchungDuplizieren(b.id)}>
					<Zeichen name="copy" />
				</button>
				<button className="icon-btn sm danger" title="Löschen" aria-label={`${z.titel} löschen`} onClick={() => tun.buchungLoeschen(b.id)}>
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
				<h2>Über die Jahre</h2>
			</div>
			<div className="table-wrap">
				<table className="data rl-years">
					<thead>
						<tr>
							<th>Jahr</th>
							<th>Eingezahlt</th>
							<th>Ausgegeben</th>
							{v.hasUmb && <th>Sparkonto</th>}
							<th>Stand Ende</th>
						</tr>
					</thead>
					<tbody>
						{v.jahre.map((J) => {
							const g = J.ges;
							return (
								// With the keyboard, the arrows above the tab change the year
								<tr key={J.y} className={J.y === v.y ? 'sel' : ''} title={`${J.y} oben anzeigen`} onClick={() => ui.tun.zeige({ rlJahr: J.y })}>
									<td>
										{J.y}
										{J.y >= v.ny && (
											<>
												{' '}
												<span className="faint">Plan</span>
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
				„Plan“ heißt: mit allen Daueraufträgen bis Jahresende und den Buchungen, die schon eingetragen sind.
			</p>
		</section>
	);
}
