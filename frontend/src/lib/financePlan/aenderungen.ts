/**
 * Finance plan: what changed between two states, as short sentences for people.
 * Needed when a newer state from someone else (or another device) arrives:
 * '"Warmmiete": 1.150 € → 1.200 €', 'Neue Zieletappe "Urlaub": 5.000 € bis Juni 2027'.
 * The selected scenario and the time of the last change do not count.
 */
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

const q = (s: string) => `„${s}“`;
const monat = (ym: string) => monthLong(ymToIdx(ym));
const pfeil = (a: string, b: string) => `${a} → ${b}`;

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

/** Name with renaming: "Warmmiete" (vorher "Miete") */
function benannt(prefix: string, a: string, b: string): string {
	return `${prefix}${q(b)}${a !== b ? ` (vorher ${q(a)})` : ''}`;
}

/** Sentence for a changed entry: a rename alone reads "heißt jetzt" */
function eintrag(prefix: string, a: string, b: string, teile: string[]): string | null {
	if (!teile.length) return a !== b ? `${prefix}${q(a)} heißt jetzt ${q(b)}` : null;
	return `${benannt(prefix, a, b)}: ${teile.join(', ')}`;
}

function posten(a: Posten | undefined, b: Posten | undefined): string | null {
	if (!a && b) {
		const wort = istTopf(b) ? 'Neuer Topf' : b.art === 'einnahme' ? 'Neue Einnahme' : 'Neue Ausgabe';
		return `${wort} ${q(b.name)}: ${eur(b.betrag)} ${b.rhythmus === 0 ? `im ${monat(b.start)}` : rhythmusLabel(b.rhythmus)}`;
	}
	if (a && !b) return `${istTopf(a) ? 'Topf ' : ''}${q(a.name)} gelöscht`;
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.betrag !== b.betrag) teile.push(pfeil(eur(a.betrag), eur(b.betrag)));
	if (a.rhythmus !== b.rhythmus) teile.push(`jetzt ${rhythmusLabel(b.rhythmus)}`);
	if (a.start !== b.start) teile.push(`${b.rhythmus === 0 ? 'im' : 'ab'} ${monat(b.start)}`);
	if (a.ende !== b.ende) teile.push(b.ende ? `bis ${monat(b.ende)}` : 'ohne Ende');
	if (a.wieInflation !== b.wieInflation || (!b.wieInflation && a.steigerung !== b.steigerung)) {
		teile.push(b.wieInflation ? 'steigt wie die Inflation' : `Steigerung ${pfeil(pctSatz(a.steigerung), pctSatz(b.steigerung))}`);
	}
	if (a.aktiv !== b.aktiv) teile.push(b.aktiv ? 'wieder eingeschaltet' : 'ausgeschaltet');
	if ((['art', 'kategorie', 'konto', 'person', 'notiz'] as const).some((k) => a[k] !== b[k])) teile.push(teile.length ? 'Details geändert' : 'geändert');
	return eintrag(istTopf(b) ? 'Topf ' : '', a.name, b.name, teile);
}

function etappe(a: Etappe | undefined, b: Etappe | undefined): string | null {
	if (!a && b) return `Neue Zieletappe ${q(b.name)}: ${eur(b.betrag)} bis ${monat(b.monat)}`;
	if (a && !b) return `Zieletappe ${q(a.name)} gelöscht`;
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.betrag !== b.betrag) teile.push(pfeil(eur(a.betrag), eur(b.betrag)));
	if (a.monat !== b.monat) teile.push(`bis ${monat(b.monat)}`);
	if (a.entnahme !== b.entnahme) teile.push(b.entnahme ? 'wird im Zielmonat ausgegeben' : 'wird nicht mehr ausgegeben');
	if (a.notiz !== b.notiz) teile.push(teile.length ? 'Notiz geändert' : 'neue Notiz');
	return eintrag('Zieletappe ', a.name, b.name, teile);
}

const schlussrate = (k: Kredit) => (k.schluss && k.schlussMonat ? `Schlussrate ${eur(k.schluss)} im ${monat(k.schlussMonat)}` : '');
/** "nach der Zinsbindung 5 %, Rate 900 €"; empty without a follow-up interest rate */
const anschluss = (k: Kredit) =>
	k.anschlussZins !== undefined ? `nach der Zinsbindung ${pctSatz(k.anschlussZins)}${k.anschlussRate ? `, Rate ${eur(k.anschlussRate)}` : ''}` : '';

/** "Verkauf im Juni 2037, 6 % Kosten"; empty without a sale */
const verkauf = (w: Vermoegenswert) => (w.verkauf ? `Verkauf im ${monat(w.verkauf)}${w.kosten ? `, ${pctSatz(w.kosten)} Kosten` : ''}` : '');

function vermoegenswert(a: Vermoegenswert | undefined, b: Vermoegenswert | undefined): string | null {
	if (!a && b) return `Neuer Vermögenswert ${q(b.name)}: ${eur(b.wert)} im ${monat(b.monat)}, ${pctSatz(b.steigerung)} pro Jahr${verkauf(b) ? `, ${verkauf(b)}` : ''}`;
	if (a && !b) return `Vermögenswert ${q(a.name)} gelöscht`;
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.wert !== b.wert) teile.push(`Wert ${pfeil(eur(a.wert), eur(b.wert))}`);
	if (a.monat !== b.monat) teile.push(`ab ${monat(b.monat)}`);
	if (a.steigerung !== b.steigerung) teile.push(`${pfeil(pctSatz(a.steigerung), pctSatz(b.steigerung))} pro Jahr`);
	if (verkauf(a) !== verkauf(b)) teile.push(verkauf(b) || 'ohne Verkauf');
	if (a.aktiv !== b.aktiv) teile.push(b.aktiv ? 'wieder eingeschaltet' : 'ausgeschaltet');
	if (a.notiz !== b.notiz) teile.push(teile.length ? 'Notiz geändert' : 'Notiz');
	return eintrag('Vermögenswert ', a.name, b.name, teile);
}

function kredit(a: Kredit | undefined, b: Kredit | undefined): string | null {
	if (!a && b) return `Neuer Kredit ${q(b.name)}: ${eur(b.betrag)} zu ${pctSatz(b.zins)}, Rate ${eur(b.rate)} ab ${monat(b.start)}${schlussrate(b) ? `, ${schlussrate(b)}` : ''}${anschluss(b) ? `, ${anschluss(b)}` : ''}`;
	if (a && !b) return `Kredit ${q(a.name)} gelöscht`;
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.betrag !== b.betrag) teile.push(`Summe ${pfeil(eur(a.betrag), eur(b.betrag))}`);
	if (a.zins !== b.zins) teile.push(`Zins ${pfeil(pctSatz(a.zins), pctSatz(b.zins))}`);
	if (a.rate !== b.rate) teile.push(`Rate ${pfeil(eur(a.rate), eur(b.rate))}`);
	if (a.sonder !== b.sonder) teile.push(`Sondertilgung ${pfeil(eur(a.sonder), eur(b.sonder))} im Jahr`);
	if (schlussrate(a) !== schlussrate(b)) teile.push(schlussrate(b) || 'ohne Schlussrate');
	if (anschluss(a) !== anschluss(b)) teile.push(anschluss(b) || 'ohne Anschlusszins');
	if (a.start !== b.start) teile.push(`ab ${monat(b.start)}`);
	if (a.aktiv !== b.aktiv) teile.push(b.aktiv ? 'wieder eingeschaltet' : 'ausgeschaltet');
	if ((['aufsKonto', 'zinsbindung', 'konto', 'notiz'] as const).some((k) => a[k] !== b[k])) teile.push(teile.length ? 'Details geändert' : 'geändert');
	return eintrag('Kredit ', a.name, b.name, teile);
}

const zeitraum = (g: Grund) => (g.bisLebensende ? 'bis Lebensende' : `${g.jahre} ${g.jahre === 1 ? 'Jahr' : 'Jahre'}`);

function grundlagen(a: Grund, b: Grund, mitDepot = false): string[] {
	const out: string[] = [];
	if (a.startkapital !== b.startkapital) out.push(`${mitDepot ? 'Startstand Sparkonto' : 'Startkapital'}: ${pfeil(eur(a.startkapital), eur(b.startkapital))}`);
	if (a.startmonat !== b.startmonat) out.push(`Planbeginn: ${pfeil(monat(a.startmonat), monat(b.startmonat))}`);
	if (zeitraum(a) !== zeitraum(b)) out.push(`Zeitraum: ${pfeil(zeitraum(a), zeitraum(b))}`);
	if (a.pauschal !== b.pauschal) out.push(`Pauschaler Überschuss: ${pfeil(eur(a.pauschal, { sign: true }), eur(b.pauschal, { sign: true }))} im Monat`);
	if (a.pauschalSteigerung !== b.pauschalSteigerung) out.push(`Steigerung des Überschusses: ${pfeil(pctSatz(a.pauschalSteigerung), pctSatz(b.pauschalSteigerung))}`);
	if (a.rendite !== b.rendite) out.push(`${mitDepot ? 'Zins Sparkonto' : 'Rendite'}: ${pfeil(pctSatz(a.rendite), pctSatz(b.rendite))}`);
	if (a.inflation !== b.inflation) out.push(`Inflation: ${pfeil(pctSatz(a.inflation), pctSatz(b.inflation))}`);
	if (a.istAnpassen !== b.istAnpassen) out.push(b.istAnpassen ? 'Prognose richtet sich jetzt nach den Ist-Ständen' : 'Prognose richtet sich nicht mehr nach den Ist-Ständen');
	return out;
}

/** Keys whose value has changed (months, actual balances) */
const geaenderteSchluessel = (a: Record<string, unknown>, b: Record<string, unknown>) =>
	[...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !gleich(a[k], b[k])).sort();

function monate(a: Record<string, MonatsEintrag>, b: Record<string, MonatsEintrag>): string[] {
	const keys = geaenderteSchluessel(a, b);
	if (keys.length > 2) return [`Korrekturen und Notizen in ${keys.length} Monaten`];
	return keys.map((k) => {
		const x = a[k] ?? { korrektur: 0, notiz: '' },
			y = b[k] ?? { korrektur: 0, notiz: '' };
		if (x.korrektur !== y.korrektur) return y.korrektur ? `Korrektur ${monat(k)}: ${eur(y.korrektur, { sign: true })}` : `Korrektur ${monat(k)} entfernt`;
		if (x.depot !== y.depot) return y.depot === undefined ? `Depot im ${monat(k)} wieder nach Plan` : `Ins Depot im ${monat(k)}: ${eur(y.depot)}`;
		return y.notiz ? `Notiz im ${monat(k)} geändert` : `Notiz im ${monat(k)} entfernt`;
	});
}

function ruhestand(a: RenteSz, b: RenteSz, name: (w: number) => string): string[] {
	const out: string[] = [];
	for (const i of [0, 1]) {
		if (a.alter[i] !== b.alter[i]) out.push(`Rentenalter ${name(i + 1)}: ${pfeil(String(a.alter[i]), String(b.alter[i]))}`);
		if (a.netto[i] !== b.netto[i]) out.push(`Rente ${name(i + 1)}: ${pfeil(eur(a.netto[i]), eur(b.netto[i]))}`);
		// statutory pension: missing means off or 0
		const ga = !!a.gesetzlich?.[i],
			gb = !!b.gesetzlich?.[i];
		if (ga !== gb) out.push(`Rente ${name(i + 1)}: ${gb ? 'gesetzlich, mit Abschlägen und Zuschlägen' : 'ohne Abschläge und Zuschläge'}`);
		const ea = a.erreicht?.[i] || 0,
			eb = b.erreicht?.[i] || 0;
		if (ea !== eb) out.push(`Schon erreichte Rente ${name(i + 1)}: ${pfeil(ea ? eur(ea) : 'keine Angabe', eb ? eur(eb) : 'keine Angabe')}`);
		const la = !!a.lang45?.[i],
			lb = !!b.lang45?.[i];
		if (la !== lb) out.push(`45 Beitragsjahre ${name(i + 1)}: ${lb ? 'ja' : 'nein'}`);
	}
	const ausgaben = (v: number | null) => (v === null ? 'wie in der Planung' : `${eur(v)} im Monat`);
	if (a.ausgaben !== b.ausgaben) out.push(`Ausgaben im Ruhestand: ${pfeil(ausgaben(a.ausgaben), ausgaben(b.ausgaben))}`);
	const rendite = (v: number | null) => (v === null ? 'wie in den Grundlagen' : pctSatz(v));
	if (a.rendite !== b.rendite) out.push(`Rendite im Ruhestand: ${pfeil(rendite(a.rendite), rendite(b.rendite))}`);
	if (a.reserve !== b.reserve) out.push(`Reserve: ${pfeil(eur(a.reserve), eur(b.reserve))}`);
	return out;
}

/** What changed in a scenario, without its name */
const depotZeitraum = (p: DepotPlan) => (p.bis ? `${monat(p.von)} bis ${monat(p.bis)}` : `ab ${monat(p.von)}`);

function depot(a: Depot | undefined, b: Depot | undefined): string[] {
	if (!a && b) {
		const plaene = b.plaene.length === 1 ? `, ${pctSatz(b.plaene[0].anteil)} der Sparrate ${depotZeitraum(b.plaene[0])}` : '';
		const ng = b.notgroschen ? `, Notgroschen ${eur(b.notgroschen)}` : '';
		const halten = b.halten ? ', Sparkonto wird nicht angetastet' : '';
		return [`Depot angelegt: Startstand ${eur(b.start)}, Rendite ${pctSatz(b.rendite)}${ng}${halten}${plaene}`, ...(b.plaene.length > 1 ? depotPlaene([], b.plaene) : [])];
	}
	if (a && !b) return ['Depot entfernt'];
	if (!a || !b) return [];
	const out: string[] = [];
	if (a.start !== b.start) out.push(`Depot, Startstand: ${pfeil(eur(a.start), eur(b.start))}`);
	if (a.rendite !== b.rendite) out.push(`Depot, Rendite: ${pfeil(pctSatz(a.rendite), pctSatz(b.rendite))}`);
	const ng = (x: Depot) => (x.notgroschen ? eur(x.notgroschen) : 'keiner');
	if ((a.notgroschen || 0) !== (b.notgroschen || 0)) out.push(`Notgroschen auf dem Sparkonto: ${pfeil(ng(a), ng(b))}`);
	const sw = (x: Depot) => pctSatz(x.schwankung ?? SCHWANKUNG_STANDARD);
	if (sw(a) !== sw(b)) out.push(`Depot, Schwankung pro Jahr: ${pfeil(sw(a), sw(b))}`);
	if (!!a.halten !== !!b.halten) out.push(b.halten ? 'Sparkonto wird nicht angetastet, Fehlendes kommt aus dem Depot' : 'Fehlendes geht wieder erst vom Sparkonto ab');
	return [...out, ...depotPlaene(a.plaene, b.plaene)];
}

function steuer(a: Steuer | undefined, b: Steuer | undefined): string[] {
	if (!a && b) return [`Steuern auf Zinsen und Gewinne eingerechnet: ${pctSatz(b.satz)}, Freibetrag ${eur(b.frei)} im Jahr`];
	if (a && !b) return ['Steuern auf Zinsen und Gewinne nicht mehr eingerechnet'];
	if (!a || !b) return [];
	const out: string[] = [];
	if (a.satz !== b.satz) out.push(`Steuersatz auf Zinsen und Gewinne: ${pfeil(pctSatz(a.satz), pctSatz(b.satz))}`);
	if (a.frei !== b.frei) out.push(`Freibetrag für Zinsen und Gewinne: ${pfeil(eur(a.frei), eur(b.frei))} im Jahr`);
	if (a.teilfrei !== b.teilfrei) out.push(`Steuerfreier Teil der Depotgewinne: ${pfeil(pctSatz(a.teilfrei), pctSatz(b.teilfrei))}`);
	return out;
}

function depotPlaene(a: DepotPlan[], b: DepotPlan[]): string[] {
	const out: string[] = [];
	for (const [x, y] of paare(a, b)) {
		if (!x && y) out.push(`Ins Depot: ${pctSatz(y.anteil)} der Sparrate ${depotZeitraum(y)}`);
		else if (x && !y) out.push(`Ins Depot: Zeitraum ${depotZeitraum(x)} gelöscht`);
		else if (x && y && !gleich(x, y)) {
			const zr = depotZeitraum(x) === depotZeitraum(y) ? depotZeitraum(y) : pfeil(depotZeitraum(x), depotZeitraum(y));
			out.push(`Ins Depot ${zr}: ${x.anteil === y.anteil ? pctSatz(y.anteil) : pfeil(pctSatz(x.anteil), pctSatz(y.anteil))}`);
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

const ART_WORT = { ausgabe: 'Ausgabe', einzahlung: 'Einzahlung', umbuchung: 'Umbuchung' } as const;
const buchungName = (b: Buchung) => (b.text ? q(b.text) : `${ART_WORT[buchungArt(b)]} am ${datumLang(b.datum)}`);

function buchung(a: Buchung | undefined, b: Buchung | undefined): string | null {
	if (!a && b) return `Rücklagen: ${buchungName(b)} neu, ${eur(b.betrag)}`;
	if (a && !b) return `Rücklagen: ${buchungName(a)} gelöscht`;
	if (!a || !b || gleich(a, b)) return null;
	if (a.betrag !== b.betrag) return `Rücklagen: ${buchungName(b)}: ${pfeil(eur(a.betrag), eur(b.betrag))}`;
	return `Rücklagen: ${buchungName(b)} geändert`;
}

function privat(a: PrivatAusgabe | undefined, b: PrivatAusgabe | undefined, name: (w: number) => string): string | null {
	if (!a && b) return `Neue private Ausgabe ${q(b.name)} von ${name(+b.person)}: ${eur(b.betrag)} ${rhythmusLabel(b.rhythmus)}`;
	if (a && !b) return `Private Ausgabe ${q(a.name)} gelöscht`;
	if (!a || !b || gleich(a, b)) return null;
	const teile: string[] = [];
	if (a.betrag !== b.betrag) teile.push(pfeil(eur(a.betrag), eur(b.betrag)));
	if (a.rhythmus !== b.rhythmus) teile.push(`jetzt ${rhythmusLabel(b.rhythmus)}`);
	if (a.person !== b.person) teile.push(`gehört jetzt ${name(+b.person)}`);
	return eintrag('Private Ausgabe ', a.name, b.name, teile);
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
	if (!nachher) return [{ text: 'Plan geleert', sz: null }];
	const personName = (d: FinanzDaten, w: number) => d.personen?.[w - 1] || `Person ${w}`;
	const name = (w: number) => personName(nachher, w);
	const zeilen: Aenderung[] = [];
	const out = { push: (...texte: string[]) => zeilen.push(...texte.map((text) => ({ text, sz: null }))) };

	// First what applies to all scenarios and is often the reason for the other lines: names and
	// retirement (setting it up extends the period of all scenarios, for example)
	for (const i of [1, 2]) {
		const x = personName(vorher, i),
			y = personName(nachher, i);
		if (x !== y) out.push(`${q(x)} heißt jetzt ${q(y)}`);
	}
	if (!vorher.rente && nachher.rente) out.push('Ruhestand eingerichtet');
	else if (vorher.rente && !nachher.rente) out.push('Ruhestand entfernt');
	else if (vorher.rente && nachher.rente) {
		nachher.rente.personen.forEach((y, i) => {
			const x = vorher.rente!.personen[i];
			if (x.geburt !== y.geburt) out.push(`Geburtsmonat ${name(i + 1)}: ${y.geburt ? monat(y.geburt) : 'entfernt'}`);
			if (x.bis !== y.bis) out.push(`Lebenserwartung ${name(i + 1)}: ${pfeil(String(x.bis), String(y.bis))} Jahre`);
		});
	}

	// Scenarios: with several, their name belongs to the line, unless the line applies to several
	// (a pot has the same name in all scenarios)
	const mehrere = nachher.szenarien.length > 1;
	const jeSzenario: { sz: string; zeilen: string[] }[] = [];
	for (const [a, b] of paare(vorher.szenarien, nachher.szenarien)) {
		if (!a && b) out.push(`Neues Szenario ${q(b.name)}`);
		else if (a && !b) out.push(`Szenario ${q(a.name)} gelöscht`);
		else if (a && b) {
			if (a.name !== b.name) out.push(`Szenario ${q(a.name)} heißt jetzt ${q(b.name)}`);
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
	if (ist.length > 2) out.push(`Ist-Stände in ${ist.length} Monaten`);
	else for (const k of ist) out.push(k in nachher.ist ? `Ist-Stand ${monat(k)}: ${eur(nachher.ist[k])}` : `Ist-Stand ${monat(k)} entfernt`);
	const istA = vorher.istDepot ?? {},
		istB = nachher.istDepot ?? {};
	const istD = geaenderteSchluessel(istA, istB);
	if (istD.length > 2) out.push(`Ist-Stände des Depots in ${istD.length} Monaten`);
	else for (const k of istD) out.push(k in istB ? `Ist Depot ${monat(k)}: ${eur(istB[k])}` : `Ist Depot ${monat(k)} entfernt`);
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
	const text = teile.join('; ') + (mehr ? ` und ${mehr} ${mehr === 1 ? 'weitere Änderung' : 'weitere Änderungen'}` : '');
	return { text, mehr, wo };
}
