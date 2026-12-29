/**
 * Finance plan: what changed between two states, as short sentences for people.
 * Needed when a newer state from someone else (or another device) arrives:
 * '"Warmmiete": 1.150 € → 1.200 €', 'Neue Zieletappe "Urlaub": 5.000 € bis Juni 2027'.
 * The selected scenario and the time of the last change do not count.
 */
import { plural, t } from '@lingui/core/macro';
import { eur, monthLong, pctSatz, ymToIdx } from './format';
import { gleich } from './merge';
import {
	buchungArt,
	datumLang,
	istTopf,
	normalize,
	rhythmusLabel,
	type Buchung,
	type Depot,
	type DepotPlan,
	type Steuer,
	type Etappe,
	type FinanzDaten,
	type Grund,
	type Kredit,
	type MonatsEintrag,
	type Posten,
	type PrivatAusgabe,
	type RenteSz,
	type Szenario,
	type Vermoegenswert,
	SCHWANKUNG_STANDARD,
} from './model';

const q = (s: string) => t`„${s}“`;
const monat = (ym: string) => monthLong(ymToIdx(ym));
const pfeil = (a: string, b: string) => `${a} → ${b}`;
/** "90 € monatlich" */
const jeRhythmus = (x: { betrag: number; rhythmus: number }) => `${eur(x.betrag)} ${rhythmusLabel(x.rhythmus)}`;

function lesbar(d: unknown): FinanzDaten | null {
	try {
		return d ? normalize(d) : null;
	} catch {
		return null;
	}
}

/** Pairs per ID in the order of `nachher`, deleted ones after them at their former position */
function paare<T extends { id: string }>(vorher: T[], nachher: T[]): [T | undefined, T | undefined][] {
	const alt = new Map(vorher.map((x) => [x.id, x]));
	const neu = new Set(nachher.map((x) => x.id));
	const out: [T | undefined, T | undefined][] = nachher.map((x) => [alt.get(x.id), x]);
	for (const x of vorher) if (!neu.has(x.id)) out.push([x, undefined]);
	return out;
}

/** An entry at the beginning of a line */
const NENNEN = {
	posten: q,
	topf: (name: string) => t`Topf „${name}“`,
	etappe: (name: string) => t`Zieletappe „${name}“`,
	wert: (name: string) => t`Vermögenswert „${name}“`,
	kredit: (name: string) => t`Kredit „${name}“`,
	privat: (name: string) => t`Private Ausgabe „${name}“`,
};
type Ding = keyof typeof NENNEN;

const geloescht = (ding: Ding, name: string): string => t`${NENNEN[ding](name)} gelöscht`;
const heisstJetzt = (bisher: string, name: string): string => t`${bisher} heißt jetzt „${name}“`;

/** Name with renaming: "Warmmiete" (vorher "Miete") */
const benannt = (ding: Ding, a: string, b: string): string => (a !== b ? `${NENNEN[ding](b)} ${t`(vorher „${a}“)`}` : NENNEN[ding](b));

/** Sentence for a changed entry: a rename alone reads "heißt jetzt" */
function eintrag(ding: Ding, a: string, b: string, teile: string[]): string | null {
	if (!teile.length) return a !== b ? heisstJetzt(NENNEN[ding](a), b) : null;
	return `${benannt(ding, a, b)}: ${teile.join(', ')}`;
}

const anAus = (an: boolean): string => (an ? t`wieder eingeschaltet` : t`ausgeschaltet`);
/** For fields that are not worth a line of their own */
const sonstGeaendert = (teile: string[]): string => (teile.length ? t`Details geändert` : t`geändert`);

function posten(a: Posten | undefined, b: Posten | undefined): string | null {
	if (!a && b) {
		const betrag = b.rhythmus === 0 ? t`${eur(b.betrag)} im ${monat(b.start)}` : jeRhythmus(b);
		if (istTopf(b)) return t`Neuer Topf „${b.name}“: ${betrag}`;
		return b.art === 'einnahme' ? t`Neue Einnahme „${b.name}“: ${betrag}` : t`Neue Ausgabe „${b.name}“: ${betrag}`;
	}
	if (a && !b) return geloescht(istTopf(a) ? 'topf' : 'posten', a.name);
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.betrag !== b.betrag) teile.push(pfeil(eur(a.betrag), eur(b.betrag)));
	if (a.rhythmus !== b.rhythmus) teile.push(t`jetzt ${rhythmusLabel(b.rhythmus)}`);
	if (a.start !== b.start) teile.push(b.rhythmus === 0 ? t`im ${monat(b.start)}` : t`ab ${monat(b.start)}`);
	if (a.ende !== b.ende) teile.push(b.ende ? t({ message: `bis ${monat(b.ende)}`, context: 'end date' }) : t`ohne Ende`);
	if (a.wieInflation !== b.wieInflation || (!b.wieInflation && a.steigerung !== b.steigerung)) {
		teile.push(b.wieInflation ? t`steigt wie die Inflation` : t({ message: `Steigerung ${pfeil(pctSatz(a.steigerung), pctSatz(b.steigerung))}`, context: 'in a sentence' }));
	}
	if (a.aktiv !== b.aktiv) teile.push(anAus(b.aktiv));
	if ((['art', 'kategorie', 'konto', 'person', 'notiz'] as const).some((k) => a[k] !== b[k])) teile.push(sonstGeaendert(teile));
	return eintrag(istTopf(b) ? 'topf' : 'posten', a.name, b.name, teile);
}

function etappe(a: Etappe | undefined, b: Etappe | undefined): string | null {
	if (!a && b) return t`Neue Zieletappe „${b.name}“: ${eur(b.betrag)} bis ${monat(b.monat)}`;
	if (a && !b) return geloescht('etappe', a.name);
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.betrag !== b.betrag) teile.push(pfeil(eur(a.betrag), eur(b.betrag)));
	if (a.monat !== b.monat) teile.push(t({ message: `bis ${monat(b.monat)}`, context: 'due date' }));
	if (a.entnahme !== b.entnahme) teile.push(b.entnahme ? t`wird im Zielmonat ausgegeben` : t`wird nicht mehr ausgegeben`);
	if (a.notiz !== b.notiz) teile.push(teile.length ? t`Notiz geändert` : t`neue Notiz`);
	return eintrag('etappe', a.name, b.name, teile);
}

const schlussrate = (k: Kredit) => (k.schluss && k.schlussMonat ? t`Schlussrate ${eur(k.schluss)} im ${monat(k.schlussMonat)}` : '');
/** "nach der Zinsbindung 5 %, Rate 900 €"; empty without a follow-up interest rate */
function anschluss(k: Kredit): string {
	if (k.anschlussZins === undefined) return '';
	const zins = pctSatz(k.anschlussZins);
	return k.anschlussRate ? t`nach der Zinsbindung ${zins}, Rate ${eur(k.anschlussRate)}` : t`nach der Zinsbindung ${zins}`;
}

/** "Verkauf im Juni 2037, 6 % Kosten"; empty without a sale */
function verkauf(w: Vermoegenswert): string {
	if (!w.verkauf) return '';
	return w.kosten ? t`Verkauf im ${monat(w.verkauf)}, ${pctSatz(w.kosten)} Kosten` : t`Verkauf im ${monat(w.verkauf)}`;
}
/** The filled ones as a list */
const reihe = (...teile: string[]): string => teile.filter(Boolean).join(', ');

function vermoegenswert(a: Vermoegenswert | undefined, b: Vermoegenswert | undefined): string | null {
	if (!a && b) return reihe(t`Neuer Vermögenswert „${b.name}“: ${eur(b.wert)} im ${monat(b.monat)}, ${pctSatz(b.steigerung)} pro Jahr`, verkauf(b));
	if (a && !b) return geloescht('wert', a.name);
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.wert !== b.wert) teile.push(t({ message: `Wert ${pfeil(eur(a.wert), eur(b.wert))}`, context: 'in a sentence' }));
	if (a.monat !== b.monat) teile.push(t`ab ${monat(b.monat)}`);
	if (a.steigerung !== b.steigerung) teile.push(t`${pfeil(pctSatz(a.steigerung), pctSatz(b.steigerung))} pro Jahr`);
	if (verkauf(a) !== verkauf(b)) teile.push(verkauf(b) || t`ohne Verkauf`);
	if (a.aktiv !== b.aktiv) teile.push(anAus(b.aktiv));
	if (a.notiz !== b.notiz) teile.push(teile.length ? t`Notiz geändert` : t({ message: 'Notiz', context: 'in a sentence' }));
	return eintrag('wert', a.name, b.name, teile);
}

function kredit(a: Kredit | undefined, b: Kredit | undefined): string | null {
	if (!a && b) return reihe(t`Neuer Kredit „${b.name}“: ${eur(b.betrag)} zu ${pctSatz(b.zins)}, Rate ${eur(b.rate)} ab ${monat(b.start)}`, schlussrate(b), anschluss(b));
	if (a && !b) return geloescht('kredit', a.name);
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.betrag !== b.betrag) teile.push(t({ message: `Summe ${pfeil(eur(a.betrag), eur(b.betrag))}`, context: 'loan' }));
	if (a.zins !== b.zins) teile.push(t({ message: `Zins ${pfeil(pctSatz(a.zins), pctSatz(b.zins))}`, context: 'loan' }));
	if (a.rate !== b.rate) teile.push(t({ message: `Rate ${pfeil(eur(a.rate), eur(b.rate))}`, context: 'loan' }));
	if (a.sonder !== b.sonder) teile.push(t`Sondertilgung ${pfeil(eur(a.sonder), eur(b.sonder))} im Jahr`);
	if (schlussrate(a) !== schlussrate(b)) teile.push(schlussrate(b) || t`ohne Schlussrate`);
	if (anschluss(a) !== anschluss(b)) teile.push(anschluss(b) || t`ohne Anschlusszins`);
	if (a.start !== b.start) teile.push(t`ab ${monat(b.start)}`);
	if (a.aktiv !== b.aktiv) teile.push(anAus(b.aktiv));
	if ((['aufsKonto', 'zinsbindung', 'konto', 'notiz'] as const).some((k) => a[k] !== b[k])) teile.push(sonstGeaendert(teile));
	return eintrag('kredit', a.name, b.name, teile);
}

const zeitraum = (g: Grund) => (g.bisLebensende ? t`bis Lebensende` : plural(g.jahre, { one: '# Jahr', other: '# Jahre' }));

function grundlagen(a: Grund, b: Grund, mitDepot = false): string[] {
	const out: string[] = [];
	const start = pfeil(eur(a.startkapital), eur(b.startkapital)),
		rendite = pfeil(pctSatz(a.rendite), pctSatz(b.rendite));
	if (a.startkapital !== b.startkapital) out.push(mitDepot ? t`Startstand Sparkonto: ${start}` : t`Startkapital: ${start}`);
	if (a.startmonat !== b.startmonat) out.push(t`Planbeginn: ${pfeil(monat(a.startmonat), monat(b.startmonat))}`);
	if (zeitraum(a) !== zeitraum(b)) out.push(t`Zeitraum: ${pfeil(zeitraum(a), zeitraum(b))}`);
	if (a.pauschal !== b.pauschal) out.push(t`Pauschaler Überschuss: ${pfeil(eur(a.pauschal, { sign: true }), eur(b.pauschal, { sign: true }))} im Monat`);
	if (a.pauschalSteigerung !== b.pauschalSteigerung) out.push(t`Steigerung des Überschusses: ${pfeil(pctSatz(a.pauschalSteigerung), pctSatz(b.pauschalSteigerung))}`);
	if (a.rendite !== b.rendite) out.push(mitDepot ? t`Zins Sparkonto: ${rendite}` : t`Rendite: ${rendite}`);
	if (a.inflation !== b.inflation) out.push(t`Inflation: ${pfeil(pctSatz(a.inflation), pctSatz(b.inflation))}`);
	if (a.istAnpassen !== b.istAnpassen) out.push(b.istAnpassen ? t`Prognose richtet sich jetzt nach den Ist-Ständen` : t`Prognose richtet sich nicht mehr nach den Ist-Ständen`);
	return out;
}

/** Keys whose value has changed (months, actual balances) */
const geaenderteSchluessel = (a: Record<string, unknown>, b: Record<string, unknown>) =>
	[...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !gleich(a[k], b[k])).sort();

function monate(a: Record<string, MonatsEintrag>, b: Record<string, MonatsEintrag>): string[] {
	const keys = geaenderteSchluessel(a, b);
	if (keys.length > 2) return [t`Korrekturen und Notizen in ${keys.length} Monaten`];
	return keys.map((k) => {
		const x = a[k] ?? { korrektur: 0, notiz: '' },
			y = b[k] ?? { korrektur: 0, notiz: '' };
		if (x.korrektur !== y.korrektur) return y.korrektur ? t`Korrektur ${monat(k)}: ${eur(y.korrektur, { sign: true })}` : t`Korrektur ${monat(k)} entfernt`;
		if (x.depot !== y.depot) return y.depot === undefined ? t`Depot im ${monat(k)} wieder nach Plan` : t`Ins Depot im ${monat(k)}: ${eur(y.depot)}`;
		return y.notiz ? t`Notiz im ${monat(k)} geändert` : t`Notiz im ${monat(k)} entfernt`;
	});
}

function ruhestand(a: RenteSz, b: RenteSz, name: (w: number) => string): string[] {
	const out: string[] = [];
	for (const i of [0, 1]) {
		const wer = name(i + 1);
		if (a.alter[i] !== b.alter[i]) out.push(t`Rentenalter ${wer}: ${pfeil(String(a.alter[i]), String(b.alter[i]))}`);
		if (a.netto[i] !== b.netto[i]) out.push(t`Rente ${wer}: ${pfeil(eur(a.netto[i]), eur(b.netto[i]))}`);
		// statutory pension: missing means off or 0
		const ga = !!a.gesetzlich?.[i],
			gb = !!b.gesetzlich?.[i];
		if (ga !== gb) out.push(gb ? t`Rente ${wer}: gesetzlich, mit Abschlägen und Zuschlägen` : t`Rente ${wer}: ohne Abschläge und Zuschläge`);
		const ea = a.erreicht?.[i] || 0,
			eb = b.erreicht?.[i] || 0;
		const erreicht = (v: number) => (v ? eur(v) : t`keine Angabe`);
		if (ea !== eb) out.push(t`Schon erreichte Rente ${wer}: ${pfeil(erreicht(ea), erreicht(eb))}`);
		const la = !!a.lang45?.[i],
			lb = !!b.lang45?.[i];
		if (la !== lb) out.push(lb ? t`45 Beitragsjahre ${wer}: ja` : t`45 Beitragsjahre ${wer}: nein`);
	}
	const ausgaben = (v: number | null) => (v === null ? t`wie in der Planung` : t`${eur(v)} im Monat`);
	if (a.ausgaben !== b.ausgaben) out.push(t`Ausgaben im Ruhestand: ${pfeil(ausgaben(a.ausgaben), ausgaben(b.ausgaben))}`);
	const rendite = (v: number | null) => (v === null ? t`wie in den Grundlagen` : pctSatz(v));
	if (a.rendite !== b.rendite) out.push(t`Rendite im Ruhestand: ${pfeil(rendite(a.rendite), rendite(b.rendite))}`);
	if (a.reserve !== b.reserve) out.push(t`Reserve: ${pfeil(eur(a.reserve), eur(b.reserve))}`);
	return out;
}

/** What changed in a scenario, without its name */
const depotZeitraum = (p: DepotPlan) => (p.bis ? t({ message: `${monat(p.von)} bis ${monat(p.bis)}`, context: 'period in a sentence' }) : t`ab ${monat(p.von)}`);
const depotAnteil = (p: DepotPlan) => t`${pctSatz(p.anteil)} der Sparrate ${depotZeitraum(p)}`;

function depot(a: Depot | undefined, b: Depot | undefined): string[] {
	if (!a && b) {
		const angelegt = reihe(
			t`Depot angelegt: Startstand ${eur(b.start)}, Rendite ${pctSatz(b.rendite)}`,
			b.notgroschen ? t({ message: `Notgroschen ${eur(b.notgroschen)}`, context: 'in a sentence' }) : '',
			b.halten ? t`Sparkonto wird nicht angetastet` : '',
			b.plaene.length === 1 ? depotAnteil(b.plaene[0]) : ''
		);
		return [angelegt, ...(b.plaene.length > 1 ? depotPlaene([], b.plaene) : [])];
	}
	if (a && !b) return [t`Depot entfernt`];
	if (!a || !b) return [];
	const out: string[] = [];
	if (a.start !== b.start) out.push(t`Depot, Startstand: ${pfeil(eur(a.start), eur(b.start))}`);
	if (a.rendite !== b.rendite) out.push(t`Depot, Rendite: ${pfeil(pctSatz(a.rendite), pctSatz(b.rendite))}`);
	const ng = (x: Depot) => (x.notgroschen ? eur(x.notgroschen) : t({ message: 'keiner', context: 'emergency fund' }));
	if ((a.notgroschen || 0) !== (b.notgroschen || 0)) out.push(t`Notgroschen auf dem Sparkonto: ${pfeil(ng(a), ng(b))}`);
	const sw = (x: Depot) => pctSatz(x.schwankung ?? SCHWANKUNG_STANDARD);
	if (sw(a) !== sw(b)) out.push(t`Depot, Schwankung pro Jahr: ${pfeil(sw(a), sw(b))}`);
	if (!!a.halten !== !!b.halten) out.push(b.halten ? t`Sparkonto wird nicht angetastet, Fehlendes kommt aus dem Depot` : t`Fehlendes geht wieder erst vom Sparkonto ab`);
	return [...out, ...depotPlaene(a.plaene, b.plaene)];
}

function steuer(a: Steuer | undefined, b: Steuer | undefined): string[] {
	if (!a && b) return [t`Steuern auf Zinsen und Gewinne eingerechnet: ${pctSatz(b.satz)}, Freibetrag ${eur(b.frei)} im Jahr`];
	if (a && !b) return [t`Steuern auf Zinsen und Gewinne nicht mehr eingerechnet`];
	if (!a || !b) return [];
	const out: string[] = [];
	if (a.satz !== b.satz) out.push(t`Steuersatz auf Zinsen und Gewinne: ${pfeil(pctSatz(a.satz), pctSatz(b.satz))}`);
	if (a.frei !== b.frei) out.push(t`Freibetrag für Zinsen und Gewinne: ${pfeil(eur(a.frei), eur(b.frei))} im Jahr`);
	if (a.teilfrei !== b.teilfrei) out.push(t`Steuerfreier Teil der Depotgewinne: ${pfeil(pctSatz(a.teilfrei), pctSatz(b.teilfrei))}`);
	return out;
}

function depotPlaene(a: DepotPlan[], b: DepotPlan[]): string[] {
	const out: string[] = [];
	for (const [x, y] of paare(a, b)) {
		if (!x && y) out.push(t`Ins Depot: ${depotAnteil(y)}`);
		else if (x && !y) out.push(t`Ins Depot: Zeitraum ${depotZeitraum(x)} gelöscht`);
		else if (x && y && !gleich(x, y)) {
			const zr = depotZeitraum(x) === depotZeitraum(y) ? depotZeitraum(y) : pfeil(depotZeitraum(x), depotZeitraum(y));
			out.push(t`Ins Depot ${zr}: ${x.anteil === y.anteil ? pctSatz(y.anteil) : pfeil(pctSatz(x.anteil), pctSatz(y.anteil))}`);
		}
	}
	return out;
}

function imSzenario(a: Szenario, b: Szenario, name: (w: number) => string): string[] {
	const out: string[] = [...grundlagen(a.grund, b.grund, !!b.depot), ...depot(a.depot, b.depot), ...steuer(a.steuer, b.steuer)];
	for (const [x, y] of paare(a.posten, b.posten)) {
		const s = posten(x, y);
		if (s) out.push(s);
	}
	for (const [x, y] of paare(a.etappen, b.etappen)) {
		const s = etappe(x, y);
		if (s) out.push(s);
	}
	for (const [x, y] of paare(a.kredite ?? [], b.kredite ?? [])) {
		const s = kredit(x, y);
		if (s) out.push(s);
	}
	for (const [x, y] of paare(a.werte ?? [], b.werte ?? [])) {
		const s = vermoegenswert(x, y);
		if (s) out.push(s);
	}
	out.push(...monate(a.monate, b.monate), ...ruhestand(a.rente, b.rente, name));
	return out;
}

function buchungName(b: Buchung): string {
	if (b.text) return q(b.text);
	const am = datumLang(b.datum);
	return { ausgabe: t`Ausgabe am ${am}`, einzahlung: t`Einzahlung am ${am}`, umbuchung: t`Umbuchung am ${am}` }[buchungArt(b)];
}

function buchung(a: Buchung | undefined, b: Buchung | undefined): string | null {
	if (!a && b) return t`Rücklagen: ${buchungName(b)} neu, ${eur(b.betrag)}`;
	if (a && !b) return t`Rücklagen: ${buchungName(a)} gelöscht`;
	if (!a || !b || gleich(a, b)) return null;
	if (a.betrag !== b.betrag) return t`Rücklagen: ${buchungName(b)}: ${pfeil(eur(a.betrag), eur(b.betrag))}`;
	return t`Rücklagen: ${buchungName(b)} geändert`;
}

function privat(a: PrivatAusgabe | undefined, b: PrivatAusgabe | undefined, name: (w: number) => string): string | null {
	if (!a && b) return t`Neue private Ausgabe „${b.name}“ von ${name(+b.person)}: ${jeRhythmus(b)}`;
	if (a && !b) return geloescht('privat', a.name);
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.betrag !== b.betrag) teile.push(pfeil(eur(a.betrag), eur(b.betrag)));
	if (a.rhythmus !== b.rhythmus) teile.push(t`jetzt ${rhythmusLabel(b.rhythmus)}`);
	if (a.person !== b.person) teile.push(t`gehört jetzt ${name(+b.person)}`);
	return eintrag('privat', a.name, b.name, teile);
}

/** A change; `sz` names the scenario if the plan has several and the change concerns only one */
export interface Aenderung {
	text: string;
	sz: string | null;
}

/**
 * The changes from `vorher` to `nachher`. Empty if nothing has changed or `vorher`
 * is unknown; "Plan geleert" if `nachher` no longer exists.
 */
export function aenderungen(vorherRoh: unknown, nachherRoh: unknown): Aenderung[] {
	const vorher = lesbar(vorherRoh);
	if (!vorher) return [];
	const nachher = lesbar(nachherRoh);
	if (!nachher) return [{ text: t`Plan geleert`, sz: null }];
	const personName = (d: FinanzDaten, w: number) => d.personen?.[w - 1] || t`Person ${w}`;
	const name = (w: number) => personName(nachher, w);
	const zeilen: Aenderung[] = [];
	const out = { push: (...texte: string[]) => zeilen.push(...texte.map((text) => ({ text, sz: null }))) };

	// First what applies to all scenarios and is often the reason for the other lines: names and
	// retirement (setting it up extends the period of all scenarios, for example)
	for (const i of [1, 2]) {
		const x = personName(vorher, i),
			y = personName(nachher, i);
		if (x !== y) out.push(heisstJetzt(q(x), y));
	}
	if (!vorher.rente && nachher.rente) out.push(t`Ruhestand eingerichtet`);
	else if (vorher.rente && !nachher.rente) out.push(t`Ruhestand entfernt`);
	else if (vorher.rente && nachher.rente) {
		nachher.rente.personen.forEach((y, i) => {
			const x = vorher.rente!.personen[i];
			const wer = name(i + 1);
			if (x.geburt !== y.geburt) out.push(y.geburt ? t`Geburtsmonat ${wer}: ${monat(y.geburt)}` : t`Geburtsmonat ${wer}: entfernt`);
			if (x.bis !== y.bis) out.push(t`Lebenserwartung ${wer}: ${pfeil(String(x.bis), String(y.bis))} Jahre`);
		});
	}

	// Scenarios: with several, their name belongs to the line, unless the line applies to several
	// (a pot has the same name in all scenarios)
	const mehrere = nachher.szenarien.length > 1;
	const jeSzenario: { sz: string; zeilen: string[] }[] = [];
	for (const [a, b] of paare(vorher.szenarien, nachher.szenarien)) {
		if (!a && b) out.push(t`Neues Szenario „${b.name}“`);
		else if (a && !b) out.push(t`Szenario „${a.name}“ gelöscht`);
		else if (a && b) {
			if (a.name !== b.name) out.push(t`Szenario „${a.name}“ heißt jetzt „${b.name}“`);
			jeSzenario.push({ sz: b.name, zeilen: imSzenario(a, b, name) });
		}
	}
	const wieOft = new Map<string, number>();
	for (const s of jeSzenario) for (const z of new Set(s.zeilen)) wieOft.set(z, (wieOft.get(z) ?? 0) + 1);
	const schon = new Set<string>();
	for (const s of jeSzenario) {
		for (const z of s.zeilen) {
			if ((wieOft.get(z) ?? 0) > 1) {
				if (!schon.has(z)) out.push(z);
				schon.add(z);
			} else zeilen.push({ text: z, sz: mehrere ? s.sz : null });
		}
	}

	// Common to all scenarios: actual balances, reserves and private expenses (names and retirement come first)
	const ist = geaenderteSchluessel(vorher.ist, nachher.ist);
	if (ist.length > 2) out.push(t`Ist-Stände in ${ist.length} Monaten`);
	else for (const k of ist) out.push(k in nachher.ist ? t`Ist-Stand ${monat(k)}: ${eur(nachher.ist[k])}` : t`Ist-Stand ${monat(k)} entfernt`);
	const istA = vorher.istDepot ?? {},
		istB = nachher.istDepot ?? {};
	const istD = geaenderteSchluessel(istA, istB);
	if (istD.length > 2) out.push(t`Ist-Stände des Depots in ${istD.length} Monaten`);
	else for (const k of istD) out.push(k in istB ? t`Ist Depot ${monat(k)}: ${eur(istB[k])}` : t`Ist Depot ${monat(k)} entfernt`);
	for (const [a, b] of paare(vorher.ruecklagen.buchungen, nachher.ruecklagen.buchungen)) {
		const s = buchung(a, b);
		if (s) out.push(s);
	}
	for (const [a, b] of paare(vorher.privat ?? [], nachher.privat ?? [])) {
		const s = privat(a, b, name);
		if (s) out.push(s);
	}
	return zeilen;
}

/** The sentences per area, also for carrying over into other scenarios (uebernahme.ts) */
export const textTeile = { posten, etappe, kredit, vermoegenswert, grundlagen, monate, ruhestand, depot, steuer, depotPlaene };

/** A change as a line, with its scenario in parentheses */
export const aenderungZeile = (a: Aenderung): string => (a.sz ? `${a.text} (${a.sz})` : a.text);

/**
 * The first `n` changes as one phrase, plus how many are missing. If all concern the same
 * scenario, it is stated once in `wo` instead of after every line.
 */
export function aenderungenKurz(liste: Aenderung[], n = 3): { text: string; mehr: number; wo: string | null } {
	const mehr = Math.max(0, liste.length - n);
	const wo = liste.length && liste.every((a) => a.sz && a.sz === liste[0].sz) ? liste[0].sz : null;
	const teile = liste.slice(0, n).map((a) => (wo ? a.text : aenderungZeile(a)));
	const erste = teile.join('; ');
	const text = mehr ? plural(mehr, { one: `${erste} und # weitere Änderung`, other: `${erste} und # weitere Änderungen` }) : erste;
	return { text, mehr, wo };
}
