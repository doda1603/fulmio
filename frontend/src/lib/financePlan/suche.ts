/**
 * Finance plan: search and filters. Nothing is saved, the selection lives in the session (sitzung.ts) until the
 * page is closed.
 * - Planning: text, category, person, account and period for items, loans and assets.
 * - Reserves: text and type of the bookings (the pot filter was already there).
 * - Search across everything: items, loans, assets, goals and notes of the shown scenario,
 *   plus the bookings, with a rank (matches at the start of the name first).
 * Upper and lower case, accents and umlauts don't matter: "strom" finds "Strom", "kuche" and "kueche" find
 * "Küche". For this, text and search go through the same simplification (ä, ae → a; ß → ss).
 */
import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { MONATE, eur, fmtInput, monthLong, monthShort, ymToIdx } from './format';
import { kreditPlan } from './kredit';
import { buchungArt, datumLang, rhythmusLabel, type Buchung, type BuchungsArt, type FinanzDaten, type Kredit, type Posten, type Szenario, type Vermoegenswert } from './model';
import { anzeigeName } from './namen';

/** lower case, without accents, ß as ss, ae/oe/ue like a/o/u (same for text and search) */
export const norm = (s: string): string =>
	s
		.toLocaleLowerCase('de')
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.replace(/ß/g, 'ss')
		.replace(/([aou])e/g, '$1');

/** Search words; each one has to occur */
export const woerter = (q: string): string[] => norm(q).split(/\s+/).filter(Boolean);

/** An amount as text, so that "1250" and "1.250" find it */
const betragText = (v: number) => `${Math.round(v)} ${fmtInput(Math.round(v * 100) / 100)}`;

/** Do all words fit the text? An empty search always fits */
export function passt(q: string | string[], ...felder: (string | number | null | undefined)[]): boolean {
	const ws = typeof q === 'string' ? woerter(q) : q;
	if (!ws.length) return true;
	const text = norm(felder.map((f) => (typeof f === 'number' ? betragText(f) : (f ?? ''))).join(' '));
	return ws.every((w) => text.includes(w));
}

/* ───────── Planning ───────── */

export type Zeitraum = '' | 'jetzt' | 'endet' | 'kuenftig' | 'beendet' | 'aus';
/* eslint-disable lingui/no-unlocalized-strings -- keys, what is shown is translated */
export const ZEITRAEUME: { v: Zeitraum; label: string }[] = [
	{ v: '', label: t`Jeder Zeitraum` },
	{ v: 'jetzt', label: t`Läuft jetzt` },
	{ v: 'endet', label: t`Endet in 12 Monaten` },
	{ v: 'kuenftig', label: t`Beginnt später` },
	{ v: 'beendet', label: t`Beendet` },
	{ v: 'aus', label: t`Ausgeschaltet` },
];
/* eslint-enable lingui/no-unlocalized-strings */
/** Person: '' all, '1' and '2', 'gemeinsam' without a person */
export interface PlanFilter {
	q: string;
	kategorie: string;
	person: string;
	/** Account; '-' means without an account */
	konto: string;
	zeitraum: Zeitraum;
}
export const planFilterLeer = (): PlanFilter => ({ q: '', kategorie: '', person: '', konto: '', zeitraum: '' });
export const planFilterAktiv = (f: PlanFilter | null | undefined): boolean => !!f && !!(f.q.trim() || f.kategorie || f.person || f.konto || f.zeitraum);
/** Stored name of a category or an account together with what the page shows for it: both find the entry */
const beide = (name: string | null | undefined): string => {
	const anzeige = anzeigeName(name || '');
	return !name || anzeige === name ? anzeige : `${name} ${anzeige}`;
};
/* Values of the filter, `anzeigeName` shows them translated */
/* eslint-disable lingui/no-unlocalized-strings */
/** Category under which loans and assets are listed in the filter */
export const KAT_KREDITE = 'Kredite',
	KAT_WERTE = 'Vermögenswerte';
const KAT_OHNE = 'Ohne Kategorie';
/* eslint-enable lingui/no-unlocalized-strings */

/** Period of an entry from `von` to `bis` (null = open) in the month `mi` */
function imZeitraum(z: Zeitraum, aktiv: boolean, von: number, bis: number | null, mi: number): boolean {
	if (z === 'aus') return !aktiv;
	if (!z) return true;
	if (!aktiv) return false;
	const laeuft = von <= mi && (bis === null || bis >= mi);
	if (z === 'jetzt') return laeuft;
	if (z === 'endet') return laeuft && bis !== null && bis <= mi + 12;
	if (z === 'kuenftig') return von > mi;
	return bis !== null && bis < mi;
}

export function postenPasst(p: Posten, f: PlanFilter, mi: number, personName: (w: string) => string = (w) => t`Person ${w}`): boolean {
	if (f.kategorie && (p.kategorie || KAT_OHNE) !== f.kategorie) return false;
	if (f.person && (f.person === 'gemeinsam' ? !!p.person : p.person !== f.person)) return false;
	if (f.konto && (f.konto === '-' ? !!p.konto : p.konto !== f.konto)) return false;
	const von = ymToIdx(p.start);
	const bis = +p.rhythmus === 0 ? von : p.ende ? ymToIdx(p.ende) : null;
	if (!imZeitraum(f.zeitraum, p.aktiv, von, bis, mi)) return false;
	return passt(f.q, p.name, beide(p.kategorie), beide(p.konto), p.notiz, p.person ? personName(p.person) : '', rhythmusLabel(p.rhythmus), p.betrag);
}

export function kreditPasst(k: Kredit, f: PlanFilter, mi: number): boolean {
	if (f.kategorie && f.kategorie !== KAT_KREDITE) return false;
	if (f.person && f.person !== 'gemeinsam') return false;
	if (f.konto && (f.konto === '-' ? !!k.konto : k.konto !== f.konto)) return false;
	if (f.zeitraum) {
		const plan = kreditPlan(k);
		if (!imZeitraum(f.zeitraum, k.aktiv, plan.start, plan.ende, mi)) return false;
	}
	return passt(f.q, k.name, k.notiz, beide(k.konto), beide(KAT_KREDITE), k.betrag, k.rate);
}

export function wertPasst(w: Vermoegenswert, f: PlanFilter, mi: number): boolean {
	if (f.kategorie && f.kategorie !== KAT_WERTE) return false;
	if (f.person && f.person !== 'gemeinsam') return false;
	if (f.konto) return false;
	if (!imZeitraum(f.zeitraum, w.aktiv, ymToIdx(w.monat), w.verkauf ? ymToIdx(w.verkauf) - 1 : null, mi)) return false;
	return passt(f.q, w.name, w.notiz, beide(KAT_WERTE), w.wert);
}

/**
 * Choices for the filters: categories and accounts that occur in the scenario. Each name appears only once, it is
 * the key in the {#each}: if an own category is called "Kredite", the entry stands for its items and the loans.
 */
export function filterAuswahl(sz: Szenario): { kategorien: string[]; konten: string[]; ohneKonto: boolean; personen: boolean } {
	const kat = new Set<string>(),
		konten = new Set<string>();
	let ohneKonto = false;
	for (const p of sz.posten) {
		kat.add(p.kategorie || KAT_OHNE);
		if (p.konto) konten.add(p.konto);
		else ohneKonto = true;
	}
	for (const k of sz.kredite ?? []) {
		if (k.konto) konten.add(k.konto);
		else ohneKonto = true;
	}
	const nachName = (a: string, b: string) => anzeigeName(a).localeCompare(anzeigeName(b), locale);
	const kategorien = [...kat].sort(nachName);
	if (sz.kredite?.length && !kat.has(KAT_KREDITE)) kategorien.push(KAT_KREDITE);
	if (sz.werte?.length && !kat.has(KAT_WERTE)) kategorien.push(KAT_WERTE);
	return { kategorien, konten: [...konten].sort(nachName), ohneKonto, personen: sz.posten.some((p) => p.person) };
}

/* ───────── Reserves ───────── */

/** "03.05." */
const tagMonat = (datum: string): string => {
	const [y, m, d] = datum.split('-').map(Number);
	return new Date(y, m - 1, d).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
};

export function buchungPasst(b: Buchung, q: string, art: BuchungsArt | '', topfName: (id: string) => string): boolean {
	if (art && buchungArt(b) !== art) return false;
	return passt(q, b.text, b.von ? topfName(b.von) : '', b.nach ? topfName(b.nach) : '', b.betrag, tagMonat(b.datum), MONATE[+b.datum.slice(5, 7) - 1]);
}

/* ───────── Search across everything ───────── */

export type TrefferArt = 'posten' | 'kredit' | 'wert' | 'etappe' | 'buchung' | 'notiz';
export interface Treffer {
	art: TrefferArt;
	/** ID of the entry; for notes the month (YYYY-MM) */
	id: string;
	titel: string;
	unter: string;
	/** smaller is better */
	rang: number;
}
export const TREFFER_ART: Record<TrefferArt, string> = { posten: t`Posten`, kredit: t`Kredit`, wert: t`Vermögenswert`, etappe: t`Zieletappe`, buchung: t`Buchung`, notiz: t`Notiz` };

/** Rank: name begins with the first word 0, a word begins with it 1, only contains it 2, only in the details 3 */
function rangVon(ws: string[], titel: string): number {
	const text = norm(titel);
	if (text.startsWith(ws[0])) return 0;
	if (text.split(/[\s:,(–-]+/).some((w) => w.startsWith(ws[0]))) return 1;
	return ws.every((w) => text.includes(w)) ? 2 : 3;
}

function buchungZeile(b: Buchung, art: string, topf: string): string {
	const betrag = eur(b.betrag), datum = datumLang(b.datum);
	if (!topf) return t`${art}, ${betrag} am ${datum}`;
	switch (buchungArt(b)) {
		case 'ausgabe':
			return t`Ausgabe aus „${topf}“, ${betrag} am ${datum}`;
		case 'einzahlung':
			return t`Einzahlung aus „${topf}“, ${betrag} am ${datum}`;
		default:
			// The pot is where the money comes from or goes to
			return t`Umbuchung aus „${topf}“, ${betrag} am ${datum}`;
	}
}

export function sucheAlles(data: FinanzDaten, sz: Szenario, q: string, personName: (w: string) => string, topfName: (id: string) => string, max = 30): Treffer[] {
	const ws = woerter(q);
	if (!ws.length) return [];
	const out: Treffer[] = [];
	const dazu = (art: TrefferArt, id: string, titel: string, unter: string, ...details: (string | number | null | undefined)[]) => {
		if (passt(ws, titel, ...details)) out.push({ art, id, titel, unter, rang: rangVon(ws, titel) });
	};
	for (const p of sz.posten) {
		const wann = +p.rhythmus === 0 ? t`${eur(p.betrag)} im ${monthShort(ymToIdx(p.start))}` : `${eur(p.betrag)} ${rhythmusLabel(p.rhythmus)}`;
		dazu('posten', p.id, p.name, [p.art === 'einnahme' ? t`Einnahme` : t`Ausgabe`, wann, anzeigeName(p.kategorie), p.aktiv ? '' : t`ausgeschaltet`].filter(Boolean).join(' · '), beide(p.kategorie), beide(p.konto), p.notiz, p.person ? personName(p.person) : '', p.betrag);
	}
	for (const k of sz.kredite ?? []) dazu('kredit', k.id, k.name, t`${eur(k.betrag)}, Rate ${eur(k.rate)}`, k.notiz, beide(k.konto), TREFFER_ART.kredit, k.betrag, k.rate);
	for (const w of sz.werte ?? []) dazu('wert', w.id, w.name, t`${eur(w.wert)} im ${monthShort(ymToIdx(w.monat))}`, w.notiz, TREFFER_ART.wert, w.wert);
	for (const e of sz.etappen) dazu('etappe', e.id, e.name, t({ message: `${eur(e.betrag)} bis ${monthLong(ymToIdx(e.monat))}`, context: 'goal' }), e.notiz, TREFFER_ART.etappe, t`Ziel`, e.betrag);
	for (const b of data.ruecklagen.buchungen) {
		const topf = b.von && b.von !== 'spar' ? topfName(b.von) : b.nach && b.nach !== 'spar' ? topfName(b.nach) : '';
		const art = { ausgabe: t`Ausgabe`, einzahlung: t`Einzahlung`, umbuchung: t`Umbuchung`, '': t`Buchung` }[buchungArt(b)];
		dazu('buchung', b.id, b.text || `${art} ${topf}`.trim(), buchungZeile(b, art, topf), topf, art, b.betrag);
	}
	for (const [mk, m] of Object.entries(sz.monate)) if (m.notiz) dazu('notiz', mk, m.notiz, t`Notiz im ${monthLong(ymToIdx(mk))}`, monthLong(ymToIdx(mk)));
	return out.sort((a, b) => a.rang - b.rang || a.titel.localeCompare(b.titel, locale)).slice(0, max);
}
