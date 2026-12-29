/**
 * Finance plan: templates for life events (child, property purchase, job change/part-time/sabbatical, car).
 * A template asks for a few details, suggests the amounts and then creates ordinary entries:
 * items, loans, goals, assets. If a salary runs differently for a while, the
 * previous item ends before that, and new ones follow on, after the phase with the amount the old one would have
 * had by then. After that everything can be edited as usual; the template itself is not saved.
 * The interface is in `components/financePlan/panels/Vorlage.tsx`.
 *
 * Amounts as of December 2026: child benefit 259 € a month (267 € are planned for 2027, not yet
 * decided), basic parental allowance 65 % of net pay, at least 300 €, at most 1,800 € (a reform with
 * 330 and 1,900 € is in draft).
 */
import { clamp, eur, idxToYm, monthLong, monthShort, uid, ymToIdx } from './format';
import { rateFuerTilgung } from './kredit';
import type { Etappe, FinanzDaten, Kredit, Posten, Szenario, Vermoegenswert } from './model';
import { simulate, steigerungsFaktor, type SimOptions } from './simulate';

export type VorlageArt = 'kind' | 'immobilie' | 'job' | 'auto';

export const VORLAGEN: { art: VorlageArt; titel: string; text: string }[] = [
	{ art: 'kind', titel: 'Kind', text: 'Elternzeit mit Elterngeld, Kindergeld, Erstausstattung, Kita und laufende Kosten.' },
	{ art: 'immobilie', titel: 'Immobilienkauf', text: 'Eigenkapital, Kredit, Kaufnebenkosten, die Miete fällt weg, die Immobilie als Vermögenswert.' },
	{ art: 'job', titel: 'Jobwechsel, Teilzeit, Sabbatical', text: 'Ein Gehalt ändert sich ab einem Monat, wird weniger oder pausiert.' },
	{ art: 'auto', titel: 'Auto', text: 'Kauf bar oder finanziert, laufende Kosten, Wertverlust, Verkauf des alten.' },
];

export const KINDERGELD = 259;
export const ELTERNGELD = { satz: 65, min: 300, max: 1800 };
/** Name of a new scenario: as long as the name field allows */
const NAME_MAX = 40;
const VORLAGE_NOTIZ = (titel: string) => `Aus der Vorlage „${titel}“`;

/** A row of the preview: what is newly created, what ends or changes */
export interface Teil {
	was: 'neu' | 'endet' | 'aendert';
	text: string;
	/** Amount (per month, one-time or total), missing where none fits */
	betrag?: number;
	/** when and how often: "im Monat, Jun 2027 bis Mai 2045" */
	wann: string;
}

export interface Vorlage {
	/** Suggested name for a new scenario */
	name: string;
	teile: Teil[];
	/** writes the entries into a scenario (the IDs are created when `vorlage…` is called) */
	anwenden: (sz: Szenario) => void;
}
export type VorlageOderFehler = Vorlage | { fehler: string; feld: string };
export const istFehler = (v: VorlageOderFehler): v is { fehler: string; feld: string } => 'fehler' in v;

type NameVon = (w: number | string) => string;
type Id = () => string;
const rund = (v: number, auf = 10) => Math.round(v / auf) * auf;
const rund2 = (v: number) => Math.round(v * 100) / 100;
const zeitraum = (von: number, bis: number | null) => (bis === null ? `ab ${monthShort(von)}` : von === bis ? `im ${monthShort(von)}` : `${monthShort(von)} bis ${monthShort(bis)}`);

/** Amount of an item in a month, with its increase (like simulate) */
export function postenBetragAm(p: Posten, mi: number, inflation: number): number {
	if (!(+p.rhythmus > 0)) return +p.betrag || 0;
	return (+p.betrag || 0) * steigerungsFaktor(p.wieInflation ? inflation : +p.steigerung || 0, ymToIdx(p.start), mi);
}

const laeuftAm = (p: Posten, mi: number) => ymToIdx(p.start) <= mi && (!p.ende || ymToIdx(p.ende) >= mi);

/** a salary in the narrower sense: category "Gehalt" or named like that (no side income) */
export const istGehalt = (p: Posten): boolean => p.kategorie === 'Gehalt' || /gehalt|lohn/i.test(p.name);

/** Salaries running in the month: regular incomes, real salaries first */
export function gehaelter(sz: Szenario, mi: number): Posten[] {
	const laeuft = (p: Posten) => p.aktiv && p.art === 'einnahme' && +p.rhythmus === 1 && laeuftAm(p, mi);
	return sz.posten.filter(laeuft).sort((a, b) => +!istGehalt(a) - +!istGehalt(b));
}

/** Basic parental allowance: 65 % of net pay, rounded to 10 €, between 300 and 1,800 € */
export const elterngeldVorschlag = (netto: number): number => clamp(rund((netto * ELTERNGELD.satz) / 100), ELTERNGELD.min, ELTERNGELD.max);

/** Installment of a loan with a fixed term (annuity), to the cent */
export function rateFuerLaufzeit(betrag: number, zins: number, monate: number): number {
	if (!(monate > 0)) return 0;
	const q = zins / 1200;
	return rund2(q > 0 ? (betrag * q) / (1 - Math.pow(1 + q, -monate)) : betrag / monate);
}

/* ───────── Salary in phases ───────── */

interface Phase {
	von: number;
	/** last month (inclusive), null = permanent */
	bis: number | null;
	/** share of the previous salary (0 = paused) or a fixed new amount */
	faktor?: number;
	betrag?: number;
	name: string;
}

/**
 * Lets a salary run differently from the first phase on. The item ends before it (if it only begins there,
 * it is dropped), each phase with an amount gets a new one, after the last it continues with the previous
 * amount, calculated with its increase. An end of the item stays.
 */
function gehaltPhasen(sz: Szenario, p: Posten, phasen: Phase[], inflation: number, ids: string[], notiz: string): void {
	const q = sz.posten.find((x) => x.id === p.id);
	if (!q || !phasen.length) return;
	const orig = { ...q };
	const ende = q.ende ? ymToIdx(q.ende) : null;
	const erster = phasen[0].von;
	const neu: Posten[] = [];
	const nimm = (von: number, bis: number | null, betrag: number, name: string, i: number) => {
		if (ende !== null && von > ende) return;
		const b = bis === null ? ende : ende === null ? bis : Math.min(bis, ende);
		neu.push({ ...orig, id: ids[i], name, betrag: rund2(betrag), start: idxToYm(von), ende: b === null ? null : idxToYm(b), notiz });
	};
	phasen.forEach((ph, i) => {
		const betrag = ph.betrag ?? (ph.faktor ?? 0) * postenBetragAm(orig, ph.von, inflation);
		if (betrag > 0.004) nimm(ph.von, ph.bis, betrag, ph.name, i);
	});
	const letzte = phasen[phasen.length - 1];
	if (letzte.bis !== null) nimm(letzte.bis + 1, null, postenBetragAm(orig, letzte.bis + 1, inflation), `${orig.name} ab ${monthShort(letzte.bis + 1)}`, phasen.length);
	const i = sz.posten.indexOf(q);
	if (ymToIdx(q.start) >= erster) sz.posten.splice(i, 1, ...neu);
	else {
		q.ende = idxToYm(erster - 1);
		sz.posten.splice(i + 1, 0, ...neu);
	}
}

/** Preview rows for a salary in phases */
function phasenTeile(p: Posten, phasen: Phase[], inflation: number): Teil[] {
	const ende = p.ende ? ymToIdx(p.ende) : null;
	const out: Teil[] = [];
	for (const ph of phasen) {
		// like gehaltPhasen: nothing after the end of the item
		if (ende !== null && ph.von > ende) continue;
		const bis = ph.bis === null ? ende : ende === null ? ph.bis : Math.min(ph.bis, ende);
		const betrag = ph.betrag ?? (ph.faktor ?? 0) * postenBetragAm(p, ph.von, inflation);
		out.push(betrag > 0.004 ? { was: 'aendert', text: ph.name, betrag, wann: `im Monat, ${zeitraum(ph.von, bis)}` } : { was: 'endet', text: `${p.name} pausiert`, wann: zeitraum(ph.von, bis) });
	}
	const letzte = phasen[phasen.length - 1];
	if (letzte.bis !== null && (ende === null || letzte.bis < ende)) out.push({ was: 'aendert', text: `${p.name} wie vorher`, betrag: postenBetragAm(p, letzte.bis + 1, inflation), wann: `im Monat, ${zeitraum(letzte.bis + 1, ende)}` });
	return out;
}

function neuerPosten(x: Partial<Posten> & Pick<Posten, 'id' | 'art' | 'name' | 'betrag' | 'start'>): Posten {
	return { rhythmus: 1, ende: null, steigerung: 0, wieInflation: false, kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x };
}

/* ───────── Child ───────── */

export interface KindAngaben {
	name: string;
	/** Month of birth */
	geburt: string;
	/** Salary (item ID) of the person on parental leave, '' = nobody */
	person: string;
	monate: number;
	elterngeld: number;
	/** Salary of the second person; their parental leave follows on */
	partner: string;
	partnerMonate: number;
	partnerElterngeld: number;
	/** Salary after parental leave in % (100 = as before), until the child's age `teilzeitBis` */
	teilzeit: number;
	teilzeitBis: number;
	kindergeld: number;
	erstausstattung: number;
	kita: number;
	kosten: number;
	/** Child benefit and costs up to this age */
	bis: number;
}

/** Parental allowance suggestion from the salary (item ID) in the month of birth; without a salary the minimum amount */
export function kindElterngeld(sz: Szenario, gehaltId: string, geburt: string): number {
	const p = sz.posten.find((x) => x.id === gehaltId);
	const mi = ymToIdx(geburt);
	return p && isFinite(mi) ? elterngeldVorschlag(postenBetragAm(p, mi, +sz.grund.inflation || 0)) : ELTERNGELD.min;
}

export function kindVorschlag(sz: Szenario, heute: number): KindAngaben {
	const geburt = idxToYm(heute + 9);
	// Suggestion only from real salaries, the second person with a different one than the first
	const alle = gehaelter(sz, heute + 9).filter(istGehalt);
	const erste = alle[0];
	const g = [erste, alle.find((p) => p !== erste && (!p.person || p.person !== erste?.person))];
	const kinder = sz.posten.filter((p) => /^Kind( \d+)?: /.test(p.name)).map((p) => p.name.split(':')[0]);
	const name = kinder.length ? `Kind ${new Set(kinder).size + 1}` : 'Kind';
	return {
		name,
		geburt,
		person: g[0]?.id ?? '',
		monate: 12,
		elterngeld: kindElterngeld(sz, g[0]?.id ?? '', geburt),
		partner: g[1]?.id ?? '',
		partnerMonate: g[1] ? 2 : 0,
		partnerElterngeld: kindElterngeld(sz, g[1]?.id ?? '', geburt),
		teilzeit: 100,
		teilzeitBis: 6,
		kindergeld: KINDERGELD,
		erstausstattung: 2500,
		kita: 200,
		kosten: 450,
		bis: 18,
	};
}

export function vorlageKind(sz: Szenario, a: KindAngaben, personName: NameVon, id: Id = uid): VorlageOderFehler {
	const g = ymToIdx(a.geburt);
	if (!a.geburt || !isFinite(g)) return { fehler: 'Bitte wähle den Geburtsmonat.', feld: 'geburt' };
	const name = a.name.trim() || 'Kind';
	if (a.monate < 0 || a.monate > 36 || a.partnerMonate < 0 || a.partnerMonate > 36) return { fehler: 'Elternzeit bitte zwischen 0 und 36 Monaten.', feld: 'monate' };
	if (a.teilzeit < 0 || a.teilzeit > 100) return { fehler: 'Teilzeit bitte zwischen 0 und 100 %.', feld: 'teilzeit' };
	if (!(a.bis >= 1 && a.bis <= 27)) return { fehler: 'Bitte ein Alter zwischen 1 und 27 Jahren.', feld: 'bis' };
	const inflation = +sz.grund.inflation || 0;
	const p1 = a.person ? sz.posten.find((p) => p.id === a.person) : undefined;
	const p2 = a.partner && a.partner !== a.person ? sz.posten.find((p) => p.id === a.partner) : undefined;
	const ende = g + 12 * a.bis - 1;
	const notiz = VORLAGE_NOTIZ(name);
	const teile: Teil[] = [];
	const schritte: ((s: Szenario) => void)[] = [];

	// Parental leave: the salary pauses, parental allowance comes in; the second person follows on
	const elternzeit = (p: Posten | undefined, von: number, monate: number, elterngeld: number, teilzeit: number, danach = false) => {
		if (!p || monate <= 0) return;
		// If the salary is not running then (ends before, begins later), only the parental allowance is added
		const phasen: Phase[] = [{ von, bis: von + monate - 1, faktor: 0, name: p.name }];
		const tzBis = g + 12 * a.teilzeitBis - 1;
		if (teilzeit < 100 && tzBis >= von + monate) phasen.push({ von: von + monate, bis: tzBis, faktor: teilzeit / 100, name: `${p.name}, Teilzeit ${teilzeit} %` });
		if (laeuftAm(p, von)) {
			const ids = phasen.map(() => id()).concat(id());
			teile.push(...phasenTeile(p, phasen, inflation));
			schritte.push((s) => gehaltPhasen(s, p, phasen, inflation, ids, notiz));
		}
		if (elterngeld > 0) {
			const wer = p.person ? ` ${personName(p.person)}` : danach ? ' danach' : '';
			const pe = neuerPosten({ id: id(), art: 'einnahme', name: `${name}: Elterngeld${wer}`, betrag: rund2(elterngeld), start: idxToYm(von), ende: idxToYm(von + monate - 1), kategorie: 'Elterngeld', person: p.person, notiz });
			teile.push({ was: 'neu', text: pe.name, betrag: pe.betrag, wann: `im Monat, ${zeitraum(von, von + monate - 1)}` });
			schritte.push((s) => s.posten.push({ ...pe }));
		}
	};
	elternzeit(p1, g, a.monate, a.elterngeld, a.teilzeit);
	elternzeit(p2, g + (p1 ? Math.max(0, a.monate) : 0), a.partnerMonate, a.partnerElterngeld, 100, !!p1);

	const posten: Posten[] = [];
	if (a.kindergeld > 0) posten.push(neuerPosten({ id: id(), art: 'einnahme', name: `${name}: Kindergeld`, betrag: a.kindergeld, start: idxToYm(g), ende: idxToYm(ende), kategorie: 'Kindergeld', notiz }));
	if (a.erstausstattung > 0) posten.push(neuerPosten({ id: id(), art: 'ausgabe', name: `${name}: Erstausstattung`, betrag: a.erstausstattung, rhythmus: 0, start: idxToYm(g), kategorie: 'Kind', notiz }));
	if (a.kita > 0 && g + 12 <= ende) posten.push(neuerPosten({ id: id(), art: 'ausgabe', name: `${name}: Kita`, betrag: a.kita, start: idxToYm(g + 12), ende: idxToYm(Math.min(g + 71, ende)), kategorie: 'Kind', wieInflation: true, notiz }));
	if (a.kosten > 0) posten.push(neuerPosten({ id: id(), art: 'ausgabe', name: `${name}: laufende Kosten`, betrag: a.kosten, start: idxToYm(g), ende: idxToYm(ende), kategorie: 'Kind', wieInflation: true, notiz }));
	for (const p of posten) {
		const von = ymToIdx(p.start);
		teile.push({ was: 'neu', text: p.name, betrag: p.betrag, wann: p.rhythmus === 0 ? `einmalig im ${monthShort(von)}` : `im Monat, ${zeitraum(von, p.ende ? ymToIdx(p.ende) : null)}${p.wieInflation ? ', steigt mit der Inflation' : ''}` });
		schritte.push((s) => s.posten.push({ ...p }));
	}
	return { name: `Mit ${name}`.slice(0, NAME_MAX), teile, anwenden: (s) => schritte.forEach((f) => f(s)) };
}

/* ───────── Property purchase ───────── */

export interface ImmoAngaben {
	name: string;
	kauf: string;
	preis: number;
	/** Ancillary purchase costs in % of the price (property transfer tax, notary, land register, agent) */
	nebenkosten: number;
	/** Own funds that go into the purchase, ancillary costs included */
	eigenkapital: number;
	zins: number;
	tilgung: number;
	/** Fixed-interest period in years, 0 = none */
	bindung: number;
	/** Rent (item ID) that ends with moving in, '' = none */
	miete: string;
	/** Building fee, utilities and maintenance reserve per month */
	wohnkosten: number;
	/** Change in value per year in % */
	wert: number;
}

/** Own funds suggestion: 20 % of the price plus the ancillary costs, to 1,000 € */
export const immoEigenkapital = (a: Pick<ImmoAngaben, 'preis' | 'nebenkosten'>): number => rund(a.preis * 0.2 + (a.preis * a.nebenkosten) / 100, 1000);
/** Building fee, utilities and maintenance reserve: 1.5 % of the price per year, to 10 € */
export const immoWohnkosten = (preis: number): number => rund((preis * 0.015) / 12);

export function immoVorschlag(sz: Szenario, heute: number): ImmoAngaben {
	const preis = 400000,
		nebenkosten = 10;
	const wohnen = sz.posten.filter((p) => p.aktiv && p.art === 'ausgabe' && +p.rhythmus === 1 && (!p.ende || ymToIdx(p.ende) >= heute) && (p.kategorie === 'Wohnen' || /miete/i.test(p.name)));
	const miete = wohnen.find((p) => /miete/i.test(p.name)) ?? wohnen[0];
	return {
		name: 'Wohnung',
		kauf: idxToYm(heute + 24),
		preis,
		nebenkosten,
		eigenkapital: immoEigenkapital({ preis, nebenkosten }),
		zins: 3.5,
		tilgung: 2,
		bindung: 10,
		miete: miete?.id ?? '',
		wohnkosten: immoWohnkosten(preis),
		wert: 1.5,
	};
}

/** Loan amount: price and ancillary costs minus own funds */
export const immoKredit = (a: Pick<ImmoAngaben, 'preis' | 'nebenkosten' | 'eigenkapital'>): number => Math.max(0, rund2(a.preis * (1 + a.nebenkosten / 100) - a.eigenkapital));

export function vorlageImmobilie(sz: Szenario, a: ImmoAngaben, id: Id = uid): VorlageOderFehler {
	const k = ymToIdx(a.kauf);
	if (!a.kauf || !isFinite(k)) return { fehler: 'Bitte wähle den Monat des Kaufs.', feld: 'kauf' };
	if (!(a.preis > 0)) return { fehler: 'Bitte gib den Kaufpreis ein.', feld: 'preis' };
	if (a.nebenkosten < 0 || a.nebenkosten > 20) return { fehler: 'Kaufnebenkosten bitte zwischen 0 und 20 %.', feld: 'nebenkosten' };
	if (a.eigenkapital < 0) return { fehler: 'Eigenkapital kann nicht negativ sein.', feld: 'eigenkapital' };
	if (a.zins < 0 || a.zins > 20 || a.tilgung < 0 || a.tilgung > 20) return { fehler: 'Zins und Tilgung bitte zwischen 0 und 20 %.', feld: 'zins' };
	const summe = immoKredit(a);
	if (summe > 0 && !(a.zins + a.tilgung > 0)) return { fehler: 'Bitte eine Tilgung eintragen, sonst wird der Kredit nie getilgt.', feld: 'tilgung' };
	const name = a.name.trim() || 'Immobilie';
	const notiz = VORLAGE_NOTIZ('Immobilienkauf');
	const teile: Teil[] = [];
	const schritte: ((s: Szenario) => void)[] = [];
	const nk = rund2((a.preis * a.nebenkosten) / 100);

	const ek = Math.min(a.eigenkapital, a.preis + nk);
	if (ek > 0) {
		const e: Etappe = { id: id(), name: `Eigenkapital ${name}`, betrag: rund2(ek), monat: idxToYm(k), entnahme: true, notiz };
		teile.push({ was: 'neu', text: `Zieletappe „${e.name}“`, betrag: e.betrag, wann: `im ${monthShort(k)}, wird dann ausgegeben` });
		schritte.push((s) => s.etappen.push({ ...e }));
	}
	if (summe > 0) {
		const kr: Kredit = {
			id: id(), name: `Kredit ${name}`, betrag: summe, zins: a.zins, rate: rund2(rateFuerTilgung(summe, a.zins, a.tilgung)), start: idxToYm(k), aufsKonto: false, sonder: 0,
			zinsbindung: a.bindung > 0 ? idxToYm(k + a.bindung * 12) : null, konto: '', notiz, aktiv: true,
		};
		teile.push({ was: 'neu', text: `${kr.name}: ${eur(summe)} zu ${String(a.zins).replace('.', ',')} %`, betrag: kr.rate, wann: `Rate im Monat ab ${monthShort(k + 1)}${kr.zinsbindung ? `, Zinsbindung bis ${monthShort(k + a.bindung * 12)}` : ''}` });
		schritte.push((s) => (s.kredite = [...(s.kredite ?? []), { ...kr }]));
	}
	const w: Vermoegenswert = { id: id(), name, wert: a.preis, monat: idxToYm(k), steigerung: a.wert, notiz, aktiv: true };
	teile.push({ was: 'neu', text: `Vermögenswert „${name}“`, betrag: a.preis, wann: `ab ${monthShort(k)}, ${String(a.wert).replace('.', ',')} % pro Jahr` });
	schritte.push((s) => (s.werte = [...(s.werte ?? []), { ...w }]));
	if (a.wohnkosten > 0) {
		const p = neuerPosten({ id: id(), art: 'ausgabe', name: `${name}: Hausgeld und Rücklage`, betrag: a.wohnkosten, start: idxToYm(k), kategorie: 'Wohnen', wieInflation: true, notiz });
		teile.push({ was: 'neu', text: p.name, betrag: p.betrag, wann: `im Monat ab ${monthShort(k)}, steigt mit der Inflation` });
		schritte.push((s) => s.posten.push({ ...p }));
	}
	const miete = a.miete ? sz.posten.find((p) => p.id === a.miete) : undefined;
	if (miete && ymToIdx(miete.start) < k && (!miete.ende || ymToIdx(miete.ende) >= k)) {
		teile.push({ was: 'endet', text: `${miete.name} endet`, wann: `letzte im ${monthShort(k - 1)}` });
		schritte.push((s) => {
			const q = s.posten.find((p) => p.id === miete.id);
			if (q) q.ende = idxToYm(k - 1);
		});
	}
	return { name: `Mit ${name}`.slice(0, NAME_MAX), teile, anwenden: (s) => schritte.forEach((f) => f(s)) };
}

/* ───────── Job change, part-time, sabbatical ───────── */

export type JobArt = 'gehalt' | 'teilzeit' | 'sabbatical';
export interface JobAngaben {
	art: JobArt;
	/** Salary (item ID) */
	person: string;
	ab: string;
	/** new net pay per month (job change) */
	betrag: number;
	/** Part-time in % */
	prozent: number;
	/** last month of part-time, '' = permanent */
	bis: string;
	/** Length of the sabbatical */
	monate: number;
}

/** Suggestion for the new net pay: 10 % more than the salary in that month */
export function jobBetrag(sz: Szenario, gehaltId: string, ab: string): number {
	const p = sz.posten.find((x) => x.id === gehaltId);
	const mi = ymToIdx(ab);
	return p && isFinite(mi) ? rund(postenBetragAm(p, mi, +sz.grund.inflation || 0) * 1.1) : 0;
}

export function jobVorschlag(sz: Szenario, heute: number): JobAngaben {
	const ab = idxToYm(heute + 3);
	const g = gehaelter(sz, heute + 3)[0];
	return { art: 'gehalt', person: g?.id ?? '', ab, betrag: jobBetrag(sz, g?.id ?? '', ab), prozent: 80, bis: '', monate: 6 };
}

export function vorlageJob(sz: Szenario, a: JobAngaben, personName: NameVon, id: Id = uid): VorlageOderFehler {
	const p = sz.posten.find((x) => x.id === a.person);
	if (!p) return { fehler: 'Bitte wähle das Gehalt, das sich ändert.', feld: 'person' };
	const ab = ymToIdx(a.ab);
	if (!a.ab || !isFinite(ab)) return { fehler: 'Bitte wähle den Monat.', feld: 'ab' };
	if (ab < ymToIdx(p.start) || (p.ende && ab > ymToIdx(p.ende))) return { fehler: `${p.name} läuft ${p.ende ? `von ${monthLong(ymToIdx(p.start))} bis ${monthLong(ymToIdx(p.ende))}` : `ab ${monthLong(ymToIdx(p.start))}`}. Bitte einen Monat darin wählen.`, feld: 'ab' };
	const inflation = +sz.grund.inflation || 0;
	const wer = p.person ? ` ${personName(p.person)}` : '';
	let phasen: Phase[];
	let name: string;
	if (a.art === 'gehalt') {
		if (!(a.betrag > 0)) return { fehler: 'Bitte gib das neue Netto ein.', feld: 'betrag' };
		phasen = [{ von: ab, bis: null, betrag: a.betrag, name: `${p.name} ab ${monthShort(ab)}` }];
		name = `Neuer Job${wer}`;
	} else if (a.art === 'teilzeit') {
		if (!(a.prozent > 0 && a.prozent < 100)) return { fehler: 'Teilzeit bitte zwischen 1 und 99 %.', feld: 'prozent' };
		const bis = a.bis ? ymToIdx(a.bis) : null;
		if (bis !== null && bis < ab) return { fehler: 'Das Ende der Teilzeit muss nach ihrem Beginn liegen.', feld: 'bis' };
		phasen = [{ von: ab, bis, faktor: a.prozent / 100, name: `${p.name}, Teilzeit ${a.prozent} %` }];
		name = `Teilzeit${wer}`;
	} else {
		if (!(a.monate >= 1 && a.monate <= 36)) return { fehler: 'Sabbatical bitte zwischen 1 und 36 Monaten.', feld: 'monate' };
		phasen = [{ von: ab, bis: ab + a.monate - 1, faktor: 0, name: p.name }];
		name = `Sabbatical${wer}`;
	}
	const ids = phasen.map(() => id()).concat(id());
	const notiz = VORLAGE_NOTIZ({ gehalt: 'Jobwechsel', teilzeit: 'Teilzeit', sabbatical: 'Sabbatical' }[a.art]);
	const teile: Teil[] = [{ was: 'endet', text: `${p.name} in der bisherigen Höhe`, wann: `letzte im ${monthShort(ab - 1)}` }, ...phasenTeile(p, phasen, inflation)];
	if (ab <= ymToIdx(p.start)) teile.shift();
	return { name: name.slice(0, NAME_MAX), teile, anwenden: (s) => gehaltPhasen(s, p, phasen, inflation, ids, notiz) };
}

/* ───────── Car ───────── */

export interface AutoAngaben {
	name: string;
	kauf: string;
	preis: number;
	finanziert: boolean;
	anzahlung: number;
	zins: number;
	/** Term of the loan in months */
	laufzeit: number;
	/** Proceeds for the old car in the month of purchase, 0 = none */
	erloes: number;
	/** Insurance, tax, fuel, repairs per month; 0 if those are already in the plan */
	laufend: number;
	/** Loss of value per year in % */
	wertverlust: number;
}

/** Down payment: 20 % of the price, to 100 € */
export const autoAnzahlung = (preis: number): number => rund(preis * 0.2, 100);

export function autoVorschlag(sz: Szenario, heute: number): AutoAngaben {
	const schonAuto = sz.posten.some((p) => p.aktiv && p.art === 'ausgabe' && +p.rhythmus > 0 && p.kategorie === 'Mobilität' && (!p.ende || ymToIdx(p.ende) >= heute));
	return { name: 'Auto', kauf: idxToYm(heute + 6), preis: 30000, finanziert: false, anzahlung: autoAnzahlung(30000), zins: 5.9, laufzeit: 48, erloes: 0, laufend: schonAuto ? 0 : 250, wertverlust: 15 };
}

export function vorlageAuto(sz: Szenario, a: AutoAngaben, id: Id = uid): VorlageOderFehler {
	const k = ymToIdx(a.kauf);
	if (!a.kauf || !isFinite(k)) return { fehler: 'Bitte wähle den Monat des Kaufs.', feld: 'kauf' };
	if (!(a.preis > 0)) return { fehler: 'Bitte gib den Preis ein.', feld: 'preis' };
	if (a.finanziert && (a.anzahlung < 0 || a.anzahlung >= a.preis)) return { fehler: 'Die Anzahlung muss unter dem Preis liegen.', feld: 'anzahlung' };
	if (a.finanziert && !(a.laufzeit >= 6 && a.laufzeit <= 120)) return { fehler: 'Laufzeit bitte zwischen 6 und 120 Monaten.', feld: 'laufzeit' };
	if (a.wertverlust < 0 || a.wertverlust > 50) return { fehler: 'Wertverlust bitte zwischen 0 und 50 % im Jahr.', feld: 'wertverlust' };
	const name = a.name.trim() || 'Auto';
	const notiz = VORLAGE_NOTIZ('Auto');
	const teile: Teil[] = [];
	const schritte: ((s: Szenario) => void)[] = [];
	const bar = a.finanziert ? a.anzahlung : a.preis;
	if (bar > 0) {
		const e: Etappe = { id: id(), name: a.finanziert ? `Anzahlung ${name}` : `${name} kaufen`, betrag: rund2(bar), monat: idxToYm(k), entnahme: true, notiz };
		teile.push({ was: 'neu', text: `Zieletappe „${e.name}“`, betrag: e.betrag, wann: `im ${monthShort(k)}, wird dann ausgegeben` });
		schritte.push((s) => s.etappen.push({ ...e }));
	}
	if (a.finanziert) {
		const summe = rund2(a.preis - a.anzahlung);
		const kr: Kredit = { id: id(), name: `Kredit ${name}`, betrag: summe, zins: a.zins, rate: rateFuerLaufzeit(summe, a.zins, a.laufzeit), start: idxToYm(k), aufsKonto: false, sonder: 0, zinsbindung: null, konto: '', notiz, aktiv: true };
		teile.push({ was: 'neu', text: `${kr.name}: ${eur(summe)} zu ${String(a.zins).replace('.', ',')} %`, betrag: kr.rate, wann: `Rate im Monat, ${zeitraum(k + 1, k + a.laufzeit)}` });
		schritte.push((s) => (s.kredite = [...(s.kredite ?? []), { ...kr }]));
	}
	if (a.erloes > 0) {
		const p = neuerPosten({ id: id(), art: 'einnahme', name: 'Verkauf des alten Autos', betrag: a.erloes, rhythmus: 0, start: idxToYm(k), kategorie: 'Verkauf', notiz });
		teile.push({ was: 'neu', text: p.name, betrag: p.betrag, wann: `einmalig im ${monthShort(k)}` });
		schritte.push((s) => s.posten.push({ ...p }));
	}
	if (a.laufend > 0) {
		const p = neuerPosten({ id: id(), art: 'ausgabe', name: `${name}: laufende Kosten`, betrag: a.laufend, start: idxToYm(k), kategorie: 'Mobilität', wieInflation: true, notiz });
		teile.push({ was: 'neu', text: p.name, betrag: p.betrag, wann: `im Monat ab ${monthShort(k)}, steigt mit der Inflation` });
		schritte.push((s) => s.posten.push({ ...p }));
	}
	const w: Vermoegenswert = { id: id(), name, wert: a.preis, monat: idxToYm(k), steigerung: -a.wertverlust, notiz, aktiv: true };
	teile.push({ was: 'neu', text: `Vermögenswert „${name}“`, betrag: a.preis, wann: `ab ${monthShort(k)}, verliert ${String(a.wertverlust).replace('.', ',')} % pro Jahr` });
	schritte.push((s) => (s.werte = [...(s.werte ?? []), { ...w }]));
	return { name: `Mit ${name}`.slice(0, NAME_MAX), teile, anwenden: (s) => schritte.forEach((f) => f(s)) };
}

/* ───────── Effect ───────── */

export interface Wirkung {
	/** Capital at the end of the plan before and with the template */
	endeMi: number;
	vorher: number;
	nachher: number;
	/** lowest balance with the template, if it falls below 0 */
	minus: { mi: number; v: number } | null;
}

/** What the template changes about the capital: at the end of the plan and whether it goes negative */
export function vorlageWirkung(sz: Szenario, v: Vorlage, data: FinanzDaten, opts: SimOptions = {}): Wirkung {
	const mit = structuredClone(sz);
	v.anwenden(mit);
	const lauf = (s: Szenario) => simulate(s, data.ist, data.ruecklagen.buchungen, data.rente, { ...opts, istDepot: data.istDepot, light: true });
	const a = lauf(sz),
		b = lauf(mit);
	const ra = a.rows.slice(0, a.n),
		rb = b.rows.slice(0, b.n);
	let min = rb[0];
	for (const r of rb) if (r.saldo < min.saldo) min = r;
	return { endeMi: rb[rb.length - 1].mi, vorher: ra[ra.length - 1].saldo, nachher: rb[rb.length - 1].saldo, minus: min && min.saldo < 0 ? { mi: min.mi, v: min.saldo } : null };
}

/** "Kapital Ende 2056: 312.000 € statt 450.000 €." and, if needed, when it goes negative */
export function wirkungSatz(w: Wirkung): string {
	const d = w.nachher - w.vorher;
	let s = `Kapital Ende ${monthLong(w.endeMi)}: ${eur(w.nachher)}${Math.abs(d) >= 0.5 ? ` statt ${eur(w.vorher)} (${eur(d, { sign: true })})` : ', wie bisher'}.`;
	if (w.minus) s += ` Am tiefsten steht es im ${monthLong(w.minus.mi)} bei ${eur(w.minus.v)}.`;
	return s;
}
