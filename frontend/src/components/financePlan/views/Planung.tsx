import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { clamp, eur, fmtInput, fmtSatz, monthLong, monthShort, nowIdx, pctSatz, sum, ymToIdx } from '$lib/financePlan/format';
import { kreditPlan } from '$lib/financePlan/kredit';
import { JAHRE_MAX, type Posten } from '$lib/financePlan/model';
import { anzeigeName } from '$lib/financePlan/namen';
import { laufendProMonat } from '$lib/financePlan/planung';
import { ZEITRAEUME, filterAuswahl, kreditPasst, planFilterAktiv, planFilterLeer, postenPasst, wertPasst, type PlanFilter } from '$lib/financePlan/suche';
import { wertAm } from '$lib/financePlan/werte';
import { MonatWahl, zahl } from '../felder';
import type { FpUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { DepotListe } from './DepotListe';
import { KlappKopf } from './KlappKopf';
import { KreditRow } from './KreditRow';
import { PostenRow } from './PostenRow';
import { WertRow } from './WertRow';
import { Zahlfeld } from './Zahlfeld';

const JAHRE = Array.from({ length: JAHRE_MAX }, (_, i) => i + 1);

function zusammenstellen(ui: FpUi) {
	const { App } = ui;
	const sz = ui.S(), g = sz.grund, sim = App.sim!;
	const rpL = sim.rp, leben = !!rpL && g.bisLebensende;
	// Search and filter (suche.ts): only what matches; sums are calculated from the filtered items
	const f = App.planFilter;
	const filtern = planFilterAktiv(f);
	// What is running now (if the plan has yet to begin: in its first month), reference for filters and sums
	const bezug = clamp(nowIdx(), sim.start, sim.rows[sim.rows.length - 1].mi);
	const pn = (w: string) => ui.personName(w);
	const act = filtern ? sz.posten.filter((p) => postenPasst(p, f, bezug, pn)) : sz.posten;
	const ein = act.filter((p) => p.art === 'einnahme' && +p.rhythmus !== 0);
	const aus = act.filter((p) => p.art === 'ausgabe' && +p.rhythmus !== 0);
	const once = act.filter((p) => +p.rhythmus === 0).sort((a, b) => ymToIdx(a.start) - ymToIdx(b.start));
	const perMonth = (list: Posten[]) => laufendProMonat(list, bezug, +g.inflation || 0, rpL);
	const onceSum = sum(once.filter((p) => p.aktiv), (p) => (p.art === 'einnahme' ? 1 : -1) * p.betrag);
	const nInfl = sz.posten.filter((p) => p.wieInflation && +p.rhythmus !== 0).length;
	const kredite = (sz.kredite ?? []).filter((k) => !filtern || kreditPasst(k, f, bezug));
	const werte = (sz.werte ?? []).filter((w) => !filtern || wertPasst(w, f, bezug));
	const ni = nowIdx();
	const offen = sum(kredite.filter((k) => k.aktiv), (k) => kreditPlan(k).restAm(ni));
	const raten = sum(kredite.filter((k) => k.aktiv), (k) => kreditPlan(k).monate.get(ni + 1)?.rate ?? 0); // due next month
	// Value today of all enabled assets (0 while they only count later)
	const werteHeute = sum(werte.filter((w) => w.aktiv), (w) => wertAm(w, ni));
	const dp = sz.depot;
	const kurz = [
		leben ? t`bis Lebensende` : plural(g.jahre, { one: '# Jahr', other: '# Jahre' }),
		g.pauschal ? t`pauschal ${eur(g.pauschal, { sign: true })} im Monat` : '',
		dp ? t`Zins Sparkonto ${pctSatz(+g.rendite || 0)}` : t`Rendite ${pctSatz(+g.rendite || 0)}`,
		t`Inflation ${pctSatz(+g.inflation || 0)}`,
		sz.steuer ? t`Steuern ${pctSatz(sz.steuer.satz)}` : '',
	].filter(Boolean).join(' · ');
	return {
		g,
		sim,
		endRow: sim.horizon[sim.horizon.length - 1],
		rpL,
		leben,
		d: App.lastDelta,
		// Collapsed on tablet and phone until opened; always open on wide screens
		zu: App.zu.grund ?? true,
		/** the basics in one line, after the starting capital and its month */
		kurz,
		nInfl,
		sumTitel: t`Was im ${monthLong(bezug)} läuft, auf den Monat umgerechnet. Beendete und künftige Posten zählen nicht mit.`,
		depot: !!dp,
		steuer: sz.steuer,
		kredite,
		kreditSumme: kredite.length ? [offen >= 0.5 ? t`heute ${eur(offen)} offen` : '', raten >= 0.5 ? t`${eur(raten)} Rate pro Monat` : ''].filter(Boolean).join(', ') : '',
		werte,
		filter: f,
		filterBezug: bezug,
		filtern,
		auswahl: filterAuswahl(sz),
		treffer: act.length + kredite.length + werte.length,
		gesamt: sz.posten.length + (sz.kredite ?? []).length + (sz.werte ?? []).length,
		werteSumme: werteHeute >= 0.5 ? t`heute ${eur(werteHeute)} wert` : '',
		listen: [
			{ title: t`Regelmäßige Einnahmen`, items: ein, sum: ein.length ? t`≈ ${eur(perMonth(ein))} pro Monat` : '', art: 'einnahme' as const, einmalig: false, label: t`Einnahme`, empty: t`Gehalt, Mieteinnahmen, Kindergeld oder Nebenverdienst gehören hierher.` },
			{ title: t`Regelmäßige Ausgaben`, items: aus, sum: aus.length ? t`≈ ${eur(perMonth(aus))} pro Monat` : '', art: 'ausgabe' as const, einmalig: false, label: t`Ausgabe`, empty: t`Miete, Versicherungen, Abos, Lebensmittel, auch jährliche Beträge wie die Kfz-Versicherung.` },
			{ title: t`Einmalige Einnahmen und Ausgaben`, items: once, sum: once.length ? t`zusammen ${eur(onceSum, { sign: true })}` : '', art: 'ausgabe' as const, einmalig: true, label: t`Einmaliger Posten`, empty: t`Geplante Anschaffungen, Urlaube, Bonuszahlungen oder Steuererstattungen in einem bestimmten Monat.` },
		],
	};
}

type Zahlen = ReturnType<typeof zusammenstellen>;

/* Planning tab: basics on the left (collapsible on tablet and phone), the items on the right */
export function Planung({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const v = zusammenstellen(ui);
	return (
		<div className="planung">
			<Grundlagen ui={ui} v={v} />
			<div className="posten-col">
				<FilterLeiste ui={ui} v={v} />
				{v.filtern && !v.treffer && (
					<p className="empty-note sa-pf-leer">
						{t`Nichts passt zu dieser Suche.`} <AlleZeigen ui={ui} />
					</p>
				)}
				{v.listen.map(
					(l) =>
						(!v.filtern || l.items.length > 0) && (
							<section key={l.title} className="liste">
								<div className="liste-head">
									<h2>{l.title}</h2>
									{l.sum && (
										<span className="sum" title={l.einmalig ? undefined : v.sumTitel}>
											{l.sum}
										</span>
									)}
									<button className="btn sm" onClick={() => tun.postenPanel(null, { art: l.art, einmalig: l.einmalig })}>
										<Zeichen name="plus" /> {l.label}
									</button>
								</div>
								{l.items.length ? l.items.map((p) => <PostenRow key={p.id} ui={ui} p={p} />) : <p className="empty-note">{l.empty}</p>}
							</section>
						),
				)}
				{(!v.filtern || v.kredite.length > 0) && (
					<section className="liste">
						<div className="liste-head">
							<h2>{t`Kredite`}</h2>
							{v.kreditSumme && <span className="sum">{v.kreditSumme}</span>}
							<button className="btn sm" onClick={() => tun.kreditPanel(null)}>
								<Zeichen name="plus" /> {t`Kredit`}
							</button>
						</div>
						{v.kredite.length ? (
							v.kredite.map((k) => <KreditRow key={k.id} ui={ui} k={k} />)
						) : (
							<p className="empty-note">{t`Ein laufender oder geplanter Kredit, etwa für eine Wohnung oder ein Auto. Die Rate zählt als Ausgabe, die Restschuld zeigt der Überblick.`}</p>
						)}
					</section>
				)}
				{(!v.filtern || v.werte.length > 0) && (
					<section className="liste">
						<div className="liste-head">
							<h2>{t`Vermögenswerte`}</h2>
							{v.werteSumme && <span className="sum">{v.werteSumme}</span>}
							<button className="btn sm" onClick={() => tun.wertPanel(null)}>
								<Zeichen name="plus" /> {t`Vermögenswert`}
							</button>
						</div>
						{v.werte.length ? (
							v.werte.map((w) => <WertRow key={w.id} ui={ui} w={w} />)
						) : (
							<p className="empty-note">{t`Eine Wohnung, ein Haus oder ein Auto: Der Wert zählt zum Gesamtvermögen im Überblick, am Geldfluss ändert er nichts. Wird er verkauft, kommt der Erlös aufs Sparkonto.`}</p>
						)}
					</section>
				)}
				{!v.filtern && <DepotListe ui={ui} />}
			</div>
		</div>
	);
}

/** Reset search and filters */
function AlleZeigen({ ui }: { ui: FpUi }) {
	return (
		<button className="sa-link" onClick={() => ui.tun.zeige({ planFilter: planFilterLeer() })}>
			{t`Alle zeigen`}
		</button>
	);
}

function FilterLeiste({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { filter, auswahl } = v;
	const setze = (change: Partial<PlanFilter>) => ui.tun.zeige({ planFilter: { ...filter, ...change } });
	return (
		<div className="sa-pf" role="search" aria-label={t`Planung durchsuchen`}>
			<input
				className="input sa-pf-q"
				type="search"
				value={filter.q}
				onChange={(e) => setze({ q: e.target.value })}
				placeholder={t`Suchen: Name, Notiz, Betrag`}
				aria-label={t`Planung durchsuchen`}
				autoComplete="off"
				enterKeyHint="search"
			/>{' '}
			<div className="sa-pf-wahl">
				<select className="input" aria-label={t`Kategorie`} value={filter.kategorie} onChange={(e) => setze({ kategorie: e.target.value })}>
					<option value="">{t`Alle Kategorien`}</option>
					{auswahl.kategorien.map((k) => (
						<option key={k} value={k}>
							{anzeigeName(k)}
						</option>
					))}
				</select>{' '}
				{auswahl.personen && (
					<select className="input" aria-label={t`Person`} value={filter.person} onChange={(e) => setze({ person: e.target.value })}>
						<option value="">{t`Alle Personen`}</option>
						<option value="1">{ui.personName('1')}</option>
						<option value="2">{ui.personName('2')}</option>
						<option value="gemeinsam">{t`Gemeinsam`}</option>
					</select>
				)}{' '}
				<select className="input" aria-label={t`Konto`} value={filter.konto} onChange={(e) => setze({ konto: e.target.value })}>
					<option value="">{t`Alle Konten`}</option>
					{auswahl.konten.map((k) => (
						<option key={k} value={k}>
							{anzeigeName(k)}
						</option>
					))}
					{auswahl.ohneKonto && <option value="-">{t`Ohne Konto`}</option>}
				</select>{' '}
				<select className="input" aria-label={t`Zeitraum`} value={filter.zeitraum} onChange={(e) => setze({ zeitraum: e.target.value as PlanFilter['zeitraum'] })}>
					{ZEITRAEUME.map((z) => (
						<option key={z.v} value={z.v}>
							{z.label}
						</option>
					))}
				</select>
			</div>
			{v.filtern && (
				<p className="sa-pf-info">
					{filter.zeitraum && filter.zeitraum !== 'aus'
						? t`${v.treffer} von ${v.gesamt} Einträgen, Stand ${monthLong(v.filterBezug)}.`
						: t`${v.treffer} von ${v.gesamt} Einträgen.`}{' '}
					<AlleZeigen ui={ui} />
				</p>
			)}
		</div>
	);
}

/** Opening balance, period, return, inflation and taxes of the scenario shown */
function Grundlagen({ ui, v }: { ui: FpUi; v: Zahlen }) {
	const { tun } = ui;
	const { g, rpL, steuer } = v;
	const setze = (key: 'startkapital' | 'pauschal' | 'pauschalSteigerung' | 'rendite' | 'inflation') => (text: string) => tun.grund(key, zahl(text));
	return (
		<aside className={`grund panel ${v.zu ? 'zu' : ''}`} aria-label={t`Grundlagen`}>
			<KlappKopf ui={ui} name="grund" titel={t`Grundlagen`} zu={v.zu} />
			<p className="klapp-kurz">
				<Trans>
					Start <b>{eur(g.startkapital)}</b> im {monthShort(ymToIdx(g.startmonat))}
				</Trans>{' '}
				· {v.kurz}
			</p>{' '}
			<Zahlfeld
				label={v.depot ? t`Startstand Sparkonto` : t`Startkapital`}
				einheit="€"
				wert={fmtInput(g.startkapital)}
				onFertig={setze('startkapital')}
				platzhalter={null}
				hinweis={v.depot ? t`Was zu Beginn auf dem Sparkonto liegt. Den Stand des Depots trägst du unter „Depot“ ein.` : t`Was du zu Beginn auf dem Konto oder angelegt hast.`}
			/>{' '}
			<div className="field">
				<span className="field-label">{t`Beginn`}</span>
				<MonatWahl wert={g.startmonat} sim={v.sim} onWahl={(ym) => ym && tun.grund('startmonat', ym)} />
			</div>{' '}
			<label className="field">
				<span>{t`Zeitraum`}</span>
				<select className="input" value={v.leben ? 'leben' : String(g.jahre)} onChange={(e) => (e.target.value === 'leben' ? tun.bisLebensende() : tun.grund('jahre', +e.target.value))}>
					{rpL && <option value="leben">{t`Bis Lebensende (${monthShort(rpL.ende)})`}</option>}
					{JAHRE.map((j) => (
						<option key={j} value={String(j)}>
							{plural(j, { one: '# Jahr', other: '# Jahre' })}
						</option>
					))}
				</select>
				{rpL && !v.leben && g.jahre * 12 > v.sim.n && <span className="hint">{t`Endet mit eurem geschätzten Lebensende im ${monthLong(rpL.ende)}.`}</span>}
			</label>{' '}
			<div className="sep" />{' '}
			<Zahlfeld
				label={t`Pauschaler Überschuss pro Monat`}
				einheit="€"
				wert={fmtInput(g.pauschal)}
				onFertig={setze('pauschal')}
				hinweis={t`Optional. Für alles, was du nicht einzeln erfasst. Darf auch negativ sein.`}
			/>{' '}
			<Zahlfeld label={t`Steigerung des Überschusses pro Jahr`} einheit="%" wert={fmtSatz(g.pauschalSteigerung)} onFertig={setze('pauschalSteigerung')} />{' '}
			<div className="sep" />
			<div className="pair">
				<Zahlfeld label={v.depot ? t`Zins Sparkonto` : t`Rendite pro Jahr`} einheit="%" wert={fmtSatz(g.rendite)} onFertig={setze('rendite')} feld="rendite" />{' '}
				<Zahlfeld label={t`Inflation pro Jahr`} einheit="%" wert={fmtSatz(g.inflation)} onFertig={setze('inflation')} feld="inflation" />
			</div>{' '}
			<span className="hint" style={{ marginTop: '-8px' }}>
				{v.depot
					? t`Der Zins wird monatlich auf ein positives Sparkonto gerechnet, das Depot hat seine eigene Rendite.`
					: t`Die Rendite wird monatlich auf ein positives Kapital gerechnet, etwa für Tagesgeld oder einen ETF.`}
				{v.nInfl > 0 && ` ${plural(v.nInfl, { one: '# Posten steigt mit der Inflation.', other: '# Posten steigen mit der Inflation.' })}`}
			</span>{' '}
			<label className="check">
				<input type="checkbox" data-feld="steuer" checked={!!steuer} onChange={(e) => tun.steuerAn(e.target.checked)} />
				<span>
					{t`Steuern auf Zinsen und Gewinne`}
					<small>
						{!steuer
							? t`Rechnet Abgeltungsteuer und Soli ein, sobald der Freibetrag des Jahres verbraucht ist.`
							: v.depot
								? t`Der Freibetrag gilt pro Jahr für euch zusammen. Gewinne im Depot zählen erst beim Verkauf.`
								: t`Der Freibetrag gilt pro Jahr für euch zusammen.`}
					</small>
				</span>
			</label>{' '}
			{steuer && (
				<>
					<div className="pair">
						<Zahlfeld label={t`Steuersatz`} einheit="%" wert={fmtSatz(steuer.satz)} onFertig={(text) => tun.steuer('satz', zahl(text))} />{' '}
						<Zahlfeld label={t`Freibetrag pro Jahr`} einheit="€" wert={fmtInput(steuer.frei)} onFertig={(text) => tun.steuer('frei', zahl(text))} />
					</div>{' '}
					{v.depot && <Zahlfeld label={t`Steuerfreier Teil der Depotgewinne`} einheit="%" wert={fmtSatz(steuer.teilfrei)} onFertig={(text) => tun.steuer('teilfrei', zahl(text))} />}{' '}
					<span className="hint" style={{ marginTop: '-8px' }}>
						{t`${pctSatz(26.375)} sind Abgeltungsteuer und Soli, mit Kirchensteuer rund ${pctSatz(28)}. Der Freibetrag ist ${eur(1000)} pro Person.`}
						{v.depot && (
							<>
								{' '}
								{t`Bei Aktienfonds und Aktien-ETFs sind ${pctSatz(30)} der Gewinne steuerfrei, bei Einzelaktien ${pctSatz(0)}. Die jährliche Vorabpauschale auf Fonds rechnet der Plan nicht, sie zieht nur einen Teil der Steuer vor.`}
							</>
						)}
					</span>
				</>
			)}{' '}
			<label className="check">
				<input type="checkbox" checked={g.istAnpassen} onChange={(e) => tun.grund('istAnpassen', e.target.checked)} />
				<span>
					{t`Prognose an Ist-Stände anpassen`}
					<small>{t`Trägst du unter „Monat für Monat“ echte Kontostände ein, rechnet die Prognose ab dort mit diesem Wert weiter.`}</small>
				</span>
			</label>{' '}
			<div className="impact">
				{t`Kapital Ende ${monthLong(v.endRow.mi)}`}
				<b className={v.endRow.saldo < 0 ? 'neg' : ''}>{eur(v.endRow.saldo)}</b>
				{v.d ? (
					<Trans>
						<span className={`delta ${v.d > 0 ? 'pos' : 'neg'}`}>{eur(v.d, { sign: true })}</span> durch die letzte Änderung
					</Trans>
				) : (
					<span className="impact-hint">{t`Ändere einen Wert, um die Wirkung zu sehen.`}</span>
				)}
			</div>
		</aside>
	);
}
