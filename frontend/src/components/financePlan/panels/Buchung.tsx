import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { clamp, eur, eurC, fmtInput, monthLong, nowIdx, parseNum, uid, yearOf } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import { anzeigeName } from '$lib/financePlan/namen';
import { buchMonat, buchungArt, heuteDatum, istTopf, SPAR, SPARKONTO, validDatum, type Buchung, type BuchungsArt } from '$lib/financePlan/model';
import { rlJahr, ruecklagenRechnen, type RlJahr, type Ruecklagen } from '$lib/financePlan/ruecklagen';
import type { Ansicht } from '$lib/financePlan/sitzung';
import type { BuchungVorgabe } from '../aktionen';
import { Feld, Panel, Segmente } from '../Panel';
import { useUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { insFeld, useAnfangsfokus, useFormular, Vorschau, ZahlFeld } from './formular';

interface Eingabe {
	art: BuchungsArt;
	/** pot ID, SPAR or '' (outside) */
	von: string;
	nach: string;
	/** last chosen pot: it stays when the type changes */
	topf: string;
	betrag: string;
	datum: string;
	text: string;
}

const ARTEN = [
	{ v: 'ausgabe', label: t`Ausgabe`, titel: t`Ausgabe eintragen`, fertig: t`Ausgabe eingetragen.`, wofuer: t`z. B. Ferienwohnung, Werkstatt, Geburtstag Oma` },
	{ v: 'umbuchung', label: t`Umbuchung`, titel: t`Umbuchen`, fertig: t`Umgebucht.`, wofuer: t`z. B. Überschuss zurück, Urlaub aufstocken` },
	{ v: 'einzahlung', label: t`Einzahlung`, titel: t`Einzahlung eintragen`, fertig: t`Einzahlung eingetragen.`, wofuer: t`z. B. Anfangsbestand, Erstattung der Versicherung` },
] as const;

interface Wahl {
	id: string;
	name: string;
}

/** Pots a booking can name: the planned ones and its own, even if the scenario no longer has them */
export function buchbareToepfe(ui: Pick<Ansicht, 'S' | 'topfName'>, b: Buchung | null): Wahl[] {
	const geplant = ui.S().posten.filter(istTopf);
	const eigene = [b?.von, b?.nach].filter((id) => !!id && id !== SPAR && !geplant.some((p) => p.id === id)) as string[];
	return [...geplant.map(({ id, name }) => ({ id, name })), ...eigene.map((id) => ({ id, name: ui.topfName(id) }))];
}

/** From and to when someone chooses the type */
const seiten = (art: BuchungsArt, topf: string) => (art === 'ausgabe' ? { von: topf, nach: '' } : art === 'einzahlung' ? { von: '', nach: topf } : { von: topf, nach: SPAR });

function anfangswerte(b: Buchung | null, vorgabe: BuchungVorgabe, toepfe: Wahl[], rlFilter: string, gezeigt: number | null): Eingabe {
	const topf = [vorgabe.topf, rlFilter].find((id) => toepfe.some((x) => x.id === id)) ?? toepfe[0]?.id ?? '';
	if (b) return { art: buchungArt(b), von: b.von, nach: b.nach, topf: [b.von, b.nach].find((id) => id && id !== SPAR) ?? topf, betrag: fmtInput(b.betrag), datum: b.datum, text: b.text };
	const art = vorgabe.art ?? 'ausgabe';
	// A transfer between pots starts as topping up a pot, unless someone comes from a particular one
	const auffuellen = art === 'umbuchung' && (vorgabe.von === SPAR || !vorgabe.topf);
	// Today, or matching the year currently shown
	const heuer = yearOf(nowIdx()), jahr = gezeigt ?? heuer;
	const datum = jahr === heuer ? heuteDatum() : jahr > heuer ? `${jahr}-01-01` : `${jahr}-12-31`;
	return { art, ...(auffuellen ? { von: SPAR, nach: topf } : seiten(art, topf)), topf, betrag: fmtInput(vorgabe.betrag), datum: validDatum(vorgabe.datum) ? vorgabe.datum : datum, text: '' };
}

interface Fehler {
	feld: 'betrag' | 'datum' | 'von' | 'nach';
	text: string;
}
function fehlerIn(x: Buchung): Fehler | null {
	if (x.betrag <= 0) return { feld: 'betrag', text: t`Bitte gib einen Betrag ein, zum Beispiel 250.` };
	if (!validDatum(x.datum)) return { feld: 'datum', text: t`Bitte wähle ein Datum.` };
	if (x.art === 'umbuchung' && x.von === x.nach) return { feld: 'nach', text: t`Von und Nach müssen verschieden sein.` };
	if (x.art !== 'einzahlung' && !x.von) return { feld: 'von', text: t`Bitte wähle einen Topf.` };
	if (x.art !== 'ausgabe' && !x.nach) return { feld: 'nach', text: t`Bitte wähle einen Topf.` };
	return null;
}
function lesen(e: Eingabe, id: string): { fehler: Fehler | null; item: Buchung } {
	const betrag = Math.round(Math.abs(parseNum(e.betrag) ?? 0) * 100) / 100;
	const item = { id, art: e.art, datum: e.datum, betrag, von: e.von, nach: e.nach, text: e.text.trim() };
	return { fehler: fehlerIn(item), item };
}

const speichern =
	(item: Buchung): Aenderung =>
	(d) => {
		const liste = d.ruecklagen.buchungen, i = liste.findIndex((q) => q.id === item.id);
		if (i >= 0) liste[i] = item;
		else liste.push(item);
	};

/** "Ganzen Stand umbuchen": what is in the pot at the end of the month, null if there is nothing */
function ganzerStand(e: Eingabe, R: Ruecklagen): { name: string; stand: number } | null {
	const topf = e.art === 'umbuchung' && validDatum(e.datum) ? R.toepfe.get(e.von) : undefined;
	if (!topf) return null;
	const stand = Math.round(topf.bal[clamp(buchMonat(e) - R.first, 0, R.N - 1)] * 100) / 100;
	return stand >= 0.01 ? { name: topf.name, stand } : null;
}

/** What is in the pots after the booking and what changes in the capital, one key per sentence */
function saetze(x: Buchung, J: RlJahr, rest: Ansicht['rlRestText']): { key: string; satz: ReactNode }[] {
	const out: { key: string; satz: ReactNode }[] = [];
	for (const id of [x.von, x.nach]) {
		const topf = J.toepfe.find((q) => q.t.id === id);
		if (!topf) continue;
		const { name } = topf.t, stand = rest(topf.ende, J.y);
		if (topf.ende >= -0.5) {
			const satz = t`„${name}“ hat danach ${stand}.`;
			out.push({ key: satz, satz });
		} else {
			const minus = eur(-topf.ende), gesamt = rest(J.ges.ende, J.y);
			out.push({
				key: [name, stand, minus, gesamt].join(),
				satz: (
					<Trans>
						„{name}“ hat danach {stand}, also <b className="neg">{minus} im Minus</b>. Das Konto insgesamt: {gesamt}.
					</Trans>
				),
			});
		}
	}
	if (x.von === SPAR || x.nach === SPAR) {
		const monat = monthLong(buchMonat(x)), betrag = eur(x.betrag);
		const satz = x.von === SPAR ? t`Das Kapital ist ab ${monat} um ${betrag} niedriger.` : t`Das Kapital ist ab ${monat} um ${betrag} höher.`;
		out.push({ key: satz, satz });
	}
	if (J.min && J.min.v < -0.5) {
		const satz = t`Im ${monthLong(J.min.mi)} reicht das Rücklagenkonto dann nicht (${eur(J.min.v)}).`;
		out.push({ key: satz, satz: <span className="status-gap">{satz}</span> });
	}
	return out;
}

/** State of the reserves without the booking `id` */
function useOhne(id: string): Ruecklagen {
	const { App } = useUi();
	return ruecklagenRechnen(App.sim!, App.data!.ruecklagen.buchungen.filter((x) => x.id !== id), App.data!);
}
/** The booking's year in the reserves if it applies like this */
function useDanach(x: Buchung | null): RlJahr | null {
	const { App } = useUi();
	return x && rlJahr(ruecklagenRechnen(App.sim!, [...App.data!.ruecklagen.buchungen.filter((y) => y.id !== x.id), x], App.data!), +x.datum.slice(0, 4));
}

/** An expense, transfer or deposit in the reserve account */
export function BuchungPanel({ b, vorgabe }: { b: Buchung | null; vorgabe: BuchungVorgabe }) {
	const ui = useUi(), { App, rlRestText, tun } = ui;
	const [id] = useState(() => b?.id ?? uid());
	const R = useOhne(id), toepfe = buchbareToepfe(ui, b);
	const { werte: e, setze, fehler, setFehler } = useFormular(() => anfangswerte(b, vorgabe, toepfe, App.rlFilter, App.rlJahr));
	const betrag = useRef<HTMLInputElement>(null), datum = useRef<HTMLInputElement>(null), von = useRef<HTMLSelectElement>(null), nach = useRef<HTMLSelectElement>(null);
	useAnfangsfokus(betrag);

	const x = lesen(e, id), danach = useDanach(x.fehler ? null : x.item), alles = ganzerStand(e, R);
	const art = ARTEN.find((a) => a.v === e.art)!;

	/** From or to chosen: the pot in it stays when the type changes afterwards */
	function waehlen(change: { von?: string; nach?: string }) {
		const seite = { von: e.von, nach: e.nach, ...change };
		setze({ ...seite, topf: [seite.von, seite.nach].find((y) => y && y !== SPAR) ?? e.topf });
	}
	function absenden() {
		if (x.fehler || !danach) {
			setFehler(x.fehler?.text ?? '');
			insFeld(x.fehler && { betrag, datum, von, nach }[x.fehler.feld].current);
			return;
		}
		const { item } = x, jahr = yearOf(buchMonat(item));
		const topf = danach.toepfe.find((q) => q.t.id === (item.von && item.von !== SPAR ? item.von : item.nach));
		tun.panelZu();
		if (jahr !== App.rlJahr) tun.zeige({ rlJahr: jahr });
		const fertig = b ? t`Buchung gespeichert.` : art.fertig;
		tun.commit(speichern(item), { toast: topf ? `${fertig} ${t`„${topf.t.name}“: ${rlRestText(topf.ende, danach.y)}.`}` : fertig, undoable: true });
	}
	function loeschen() {
		tun.panelZu();
		tun.buchungLoeschen(id);
	}
	const optionen = <TopfOptionen R={R} toepfe={toepfe} jahr={validDatum(e.datum) ? +e.datum.slice(0, 4) : yearOf(nowIdx())} mitSparkonto={e.art === 'umbuchung'} />;
	return (
		<Panel titel={b ? t`Buchung bearbeiten` : art.titel} ok={b ? t`Speichern` : t`Eintragen`} onAbsenden={absenden} onLoeschen={b ? loeschen : undefined}>
			<Segmente className="segmented seg-full seg-3" label={t`Art der Buchung`} wahl={e.art} onWahl={(v) => v !== e.art && setze({ art: v, ...seiten(v, e.topf) })} optionen={ARTEN} />
			<div className="rl-fromto" data-art={e.art}>
				{e.art !== 'einzahlung' && (
					<Feld label={e.art === 'ausgabe' ? t`Aus dem Topf` : t`Von`}>
						<select className="input" name="von" ref={von} value={e.von} onChange={(ev) => waehlen({ von: ev.target.value })}>
							{optionen}
						</select>
					</Feld>
				)}
				{e.art === 'umbuchung' && (
					<button type="button" className="icon-btn sm rl-tausch" title={t`Richtung tauschen`} aria-label={t`Richtung tauschen`} onClick={() => setze({ von: e.nach, nach: e.von })}>
						<Zeichen name="swap" />
					</button>
				)}
				{e.art !== 'ausgabe' && (
					<Feld label={e.art === 'einzahlung' ? t`In den Topf` : t`Nach`}>
						<select className="input" name="nach" ref={nach} value={e.nach} onChange={(ev) => waehlen({ nach: ev.target.value })}>
							{optionen}
						</select>
					</Feld>
				)}
			</div>
			<div className="pair">
				<Feld label={t`Betrag`}>
					<ZahlFeld einheit="€" name="betrag" ref={betrag} value={e.betrag} placeholder="0" autoComplete="off" onWert={(text) => setze({ betrag: text })} />
				</Feld>
				<Feld label={t`Datum`}>
					{/* The browser reports a half-typed value as empty, so a controlled field could jump back */}
					<input className="input" type="date" name="datum" ref={datum} defaultValue={e.datum} onChange={(ev) => setze({ datum: ev.target.value })} />
				</Feld>
			</div>
			{alles && (
				<button type="button" className="rl-alles" onClick={() => setze({ betrag: fmtInput(alles.stand) })}>
					{t`Ganzen Stand von „${alles.name}“ nehmen: ${eurC(alles.stand)}`}
				</button>
			)}
			<Feld label={e.art === 'ausgabe' ? t`Wofür` : t`Notiz`}>
				<input className="input" name="text" value={e.text} maxLength={80} placeholder={art.wofuer} autoComplete="off" onChange={(ev) => setze({ text: ev.target.value })} />
			</Feld>
			<Vorschau fehler={fehler}>
				{danach &&
					saetze(x.item, danach, rlRestText).map(({ key, satz }, i) => (
						<Fragment key={key}>
							{i > 0 && ' '}
							{satz}
						</Fragment>
					))}
			</Vorschau>
		</Panel>
	);
}

/** The pots to choose from, with what is still in them at the end of the year */
function TopfOptionen({ R, toepfe, jahr, mitSparkonto }: { R: Ruecklagen; toepfe: Wahl[]; jahr: number; mitSparkonto: boolean }) {
	const rest = new Map(rlJahr(R, jahr).toepfe.map((x) => [x.t.id, x.ende]));
	return (
		<>
			{mitSparkonto && <option value={SPAR}>{anzeigeName(SPARKONTO)}</option>}
			{toepfe.map(({ id, name }) => (
				<option key={id} value={id}>
					{`${name} · ${t`${eur(rest.get(id) ?? 0)} übrig`}`}
				</option>
			))}
		</>
	);
}
