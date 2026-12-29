import { fmtInput, ymToIdx } from '$lib/financePlan/format';
import type { Posten, Szenario } from '$lib/financePlan/model';
import {
	autoAnzahlung,
	autoVorschlag,
	gehaelter,
	immoEigenkapital,
	immoVorschlag,
	immoWohnkosten,
	istFehler,
	jobBetrag,
	jobVorschlag,
	kindElterngeld,
	kindVorschlag,
	vorlageAuto,
	vorlageImmobilie,
	vorlageJob,
	vorlageKind,
	type AutoAngaben,
	type ImmoAngaben,
	type JobAngaben,
	type KindAngaben,
	type Vorlage,
	type VorlageOderFehler,
} from '$lib/financePlan/vorlagen';
import { zahl } from '../felder';

/* The template panel without an interface: suggestions that follow along, and what can be created from the details */

/** The details as they are in the fields: months as JJJJ-MM (empty: open), a switch as "1" or empty */
export type Roh<A> = { [K in keyof A]: string };
type NameVon = (w: number | string) => string;

export interface Vorlagenart<A> {
	vorschlag: (sz: Szenario, heute: number) => A;
	bauen: (sz: Szenario, a: A, personName: NameVon) => VorlageOderFehler;
	/** Amounts that follow from the other details as long as nobody changes them themselves */
	folgen: (sz: Szenario, a: A) => Partial<A>;
	/** Details that name a salary, and the month in which it has to be running */
	gehaelter: { wer: keyof A; wann: keyof A; niemand: boolean }[];
}

export const KIND: Vorlagenart<KindAngaben> = {
	vorschlag: kindVorschlag,
	bauen: vorlageKind,
	folgen: (sz, a) => ({ elterngeld: kindElterngeld(sz, a.person, a.geburt), partnerElterngeld: kindElterngeld(sz, a.partner, a.geburt) }),
	gehaelter: [
		{ wer: 'person', wann: 'geburt', niemand: true },
		{ wer: 'partner', wann: 'geburt', niemand: true },
	],
};
export const IMMOBILIE: Vorlagenart<ImmoAngaben> = {
	vorschlag: immoVorschlag,
	bauen: (sz, a) => vorlageImmobilie(sz, a),
	folgen: (_, a) => ({ eigenkapital: immoEigenkapital(a), wohnkosten: immoWohnkosten(a.preis) }),
	gehaelter: [],
};
export const JOB: Vorlagenart<JobAngaben> = {
	vorschlag: jobVorschlag,
	bauen: vorlageJob,
	folgen: (sz, a) => ({ betrag: jobBetrag(sz, a.person, a.ab) }),
	// eslint-disable-next-line lingui/no-unlocalized-strings -- a key, not a text
	gehaelter: [{ wer: 'person', wann: 'ab', niemand: false }],
};
export const AUTO: Vorlagenart<AutoAngaben> = {
	vorschlag: autoVorschlag,
	bauen: (sz, a) => vorlageAuto(sz, a),
	folgen: (_, a) => ({ anzahlung: autoAnzahlung(a.preis) }),
	gehaelter: [],
};

const schluessel = <A extends object>(a: A) => Object.keys(a) as (keyof A)[];

function alsText<A extends object>(a: A): Roh<A> {
	const text = (v: unknown) => (typeof v === 'number' ? fmtInput(v) : typeof v === 'boolean' ? (v ? '1' : '') : String(v));
	return Object.fromEntries(schluessel(a).map((k) => [k, text(a[k])])) as Roh<A>;
}
/** Reads each detail by the type of the suggestion; an empty number is 0 */
function lesen<A extends object>(muster: A, roh: Roh<A>): A {
	const wert = (k: keyof A) => (typeof muster[k] === 'number' ? zahl(roh[k]) : typeof muster[k] === 'boolean' ? roh[k] === '1' : roh[k]);
	return Object.fromEntries(schluessel(muster).map((k) => [k, wert(k)])) as A;
}

export interface VorlageStand<A> {
	roh: Roh<A>;
	/** what someone entered themselves */
	selbst: (keyof A)[];
	/** what gets created from it, or what is still missing */
	ergebnis: VorlageOderFehler;
	/** last without errors: name and loan amount stay put while someone types */
	gueltig: { a: A; v: Vorlage } | null;
}

export function vorlageAnfang<A extends object>(art: Vorlagenart<A>, sz: Szenario, muster: A, personName: NameVon): VorlageStand<A> {
	return gebaut(art, sz, muster, { roh: alsText(muster), selbst: [], gueltig: null }, personName);
}

/** A changed detail together with what follows from it */
export function mitAngabe<A extends object>(art: Vorlagenart<A>, sz: Szenario, muster: A, alt: VorlageStand<A>, k: keyof A, text: string, personName: NameVon): VorlageStand<A> {
	const roh: Roh<A> = { ...alt.roh, [k]: text }, selbst = [...alt.selbst, k];
	// If the chosen salary is not running in the new month, the first one that is then applies (or nobody)
	for (const { wer, wann, niemand } of art.gehaelter) {
		const zurWahl = gehaelter(sz, ymToIdx(roh[wann]));
		if (!(niemand && !roh[wer]) && !zurWahl.some((p) => p.id === roh[wer])) roh[wer] = niemand ? '' : (zurWahl[0]?.id ?? '');
	}
	const folgen = alsText(art.folgen(sz, lesen(muster, roh)));
	for (const f of schluessel(folgen)) if (!selbst.includes(f)) roh[f] = folgen[f]!;
	return gebaut(art, sz, muster, { roh, selbst, gueltig: alt.gueltig }, personName);
}
function gebaut<A extends object>(art: Vorlagenart<A>, sz: Szenario, muster: A, stand: Omit<VorlageStand<A>, 'ergebnis'>, personName: NameVon): VorlageStand<A> {
	const a = lesen(muster, stand.roh), ergebnis = art.bauen(sz, a, personName);
	return { ...stand, ergebnis, gueltig: istFehler(ergebnis) ? stand.gueltig : { a, v: ergebnis } };
}

/** Does a salary continue after a break or part-time? Then it increases from the return onwards */
export const mitWiedereinstieg = (v: Vorlage): boolean => v.teile.some((teil) => teil.wieder);

/** Regular expenses, one of which can end with the move-in */
export const wohnkostenZurWahl = (sz: Szenario, heute: number): Posten[] => sz.posten.filter((p) => p.aktiv && p.art === 'ausgabe' && +p.rhythmus === 1 && (!p.ende || ymToIdx(p.ende) >= heute));
