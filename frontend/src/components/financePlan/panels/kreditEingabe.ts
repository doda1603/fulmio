import { plural, t } from '@lingui/core/macro';
import { eur, eurC, fmtInput, fmtSatz, idxToYm, monthLong, nowIdx, parseNum, pctSatz, ymToIdx } from '$lib/financePlan/format';
import { anfangsTilgung, kreditPlan, rateFuerTilgung, schlussBetrag, schlussMonatFuer, type Anschluss, type Schlussrate } from '$lib/financePlan/kredit';
import type { Kredit } from '$lib/financePlan/model';
import { anzeigeName, gespeicherterName } from '$lib/financePlan/namen';
import { zahl } from '../felder';

/* The loan panel without an interface: fields that complete each other, what is in it, what is missing and the preview */

export interface KreditEingabe {
	name: string;
	betrag: string;
	zins: string;
	rate: string;
	/** initial repayment in %, only for conversion */
	tilgung: string;
	start: string;
	aufsKonto: boolean;
	schluss: string;
	schlussMonat: string | null;
	/** Which of these someone entered themselves. The other is calculated from it */
	selbst: { schluss: boolean; monat: boolean };
	/** incremented every time the form sets the month of the final payment */
	monatNr: number;
	sonder: string;
	zinsbindung: string | null;
	anschlussZins: string;
	anschlussRate: string;
	/** as shown, `kreditLesen` turns it into the stored name */
	konto: string;
	notiz: string;
	aktiv: boolean;
}

export type KreditFeld = 'name' | 'betrag' | 'rate' | 'schluss' | 'schlussMonat' | 'anschlussZins' | 'anschlussRate';
type KreditAngaben = Omit<Kredit, 'id'>;

const cent = (v: number): number => Math.round(v * 100) / 100;
const oderLeer = (v: number | undefined): string => (v ? fmtInput(v) : '');

export function kreditAnfang(k: Kredit | null, startmonat: string): KreditEingabe {
	const leer = { tilgung: '', schluss: '', schlussMonat: null, selbst: { schluss: false, monat: false }, monatNr: 0, sonder: '', zinsbindung: null, anschlussZins: '', anschlussRate: '' };
	// eslint-disable-next-line lingui/no-unlocalized-strings -- stored name
	const konto = anzeigeName('Fixkostenkonto');
	if (!k) return { ...leer, name: '', betrag: '', zins: '', rate: '', start: idxToYm(Math.max(nowIdx(), ymToIdx(startmonat))), aufsKonto: false, konto, notiz: '', aktiv: true };
	const { name, start, aufsKonto, schlussMonat = null, zinsbindung, notiz, aktiv } = k;
	return {
		...leer,
		name,
		betrag: fmtInput(k.betrag),
		zins: fmtSatz(k.zins),
		rate: fmtInput(k.rate),
		tilgung: k.betrag ? fmtInput(cent(anfangsTilgung(k))) : '',
		start,
		aufsKonto,
		schluss: oderLeer(k.schluss),
		schlussMonat,
		selbst: { schluss: !!k.schluss, monat: !!schlussMonat },
		sonder: oderLeer(k.sonder),
		zinsbindung,
		anschlussZins: fmtSatz(k.anschlussZins),
		anschlussRate: oderLeer(k.anschlussRate),
		konto: anzeigeName(k.konto),
		notiz,
		aktiv,
	};
}

/* ───────── Fields that complete each other ───────── */

/** An input together with what follows from it */
export function mitFolgen(alt: KreditEingabe, change: Partial<KreditEingabe>): KreditEingabe {
	const neu = { ...alt, ...change };
	const betrag = zahl(neu.betrag), zins = zahl(neu.zins);
	// Installment and initial repayment convert into each other; the field that changes is the other one
	if ('tilgung' in change) {
		const tilgung = parseNum(neu.tilgung);
		if (betrag > 0 && tilgung !== null) neu.rate = fmtInput(cent(rateFuerTilgung(betrag, zins, tilgung)));
	} else if ('rate' in change || 'betrag' in change || 'zins' in change) {
		const rate = zahl(neu.rate);
		neu.tilgung = betrag > 0 && rate > 0 ? fmtInput(cent(anfangsTilgung({ betrag, zins, rate }))) : '';
	}
	return schlussErgaenzen(neu);
}
/** Whoever clears the amount wants no final payment: then the month goes too */
export function mitSchluss(alt: KreditEingabe, schluss: string): KreditEingabe {
	if (!parseNum(schluss)) return monatSetzen({ ...alt, schluss, selbst: { schluss: false, monat: false } }, null);
	return schlussErgaenzen({ ...alt, schluss, selbst: { ...alt.selbst, schluss: true } });
}
/** While only the month or only the year is chosen, nobody has entered or cleared the month yet */
export function mitSchlussMonat(alt: KreditEingabe, schlussMonat: string | null, vollstaendig: boolean): KreditEingabe {
	if (!vollstaendig) return schlussErgaenzen({ ...alt, schlussMonat });
	const monat = !!schlussMonat;
	return schlussErgaenzen({ ...alt, schlussMonat, selbst: { ...alt.selbst, monat }, schluss: monat || alt.selbst.schluss ? alt.schluss : '' });
}

/** A half choice in the field (only month or only year) lapses with this, so the field starts fresh with `monatNr` */
const monatSetzen = (e: KreditEingabe, schlussMonat: string | null): KreditEingabe => ({ ...e, schlussMonat, monatNr: e.monatNr + 1 });

/** Only one of final payment and month is entered: the other follows, also when amount, interest or installment change */
function schlussErgaenzen(e: KreditEingabe): KreditEingabe {
	if (e.selbst.schluss === e.selbst.monat) return e;
	const k = kreditLesen(e), m = e.schlussMonat;
	if (e.selbst.monat) {
		const offen = rechenbar(k) && m && ymToIdx(m) > ymToIdx(k.start) ? schlussBetrag(k, m) : 0;
		return { ...e, schluss: offen > 0.005 ? fmtInput(cent(offen)) : '' };
	}
	const mi = rechenbar(k) ? schlussMonatFuer(k, zahl(e.schluss)) : null, neu = mi === null ? null : idxToYm(mi);
	return neu === m ? e : monatSetzen(e, neu);
}

/* ───────── Reading and checking ───────── */

/** Amount and installment are there: that is enough to calculate, even if something else is still missing */
const rechenbar = (k: KreditAngaben): boolean => k.betrag > 0 && k.rate > 0;

/** Final payment and follow-up financing are missing from the loan entirely while they are incomplete */
export function kreditLesen(e: KreditEingabe): KreditAngaben {
	const schluss = cent(zahl(e.schluss)), anschlussZins = parseNum(e.anschlussZins), anschlussRate = zahl(e.anschlussRate);
	return {
		...(schluss > 0 && e.schlussMonat ? { schluss, schlussMonat: e.schlussMonat } : {}),
		// The installment afterwards only if it changes
		...(e.zinsbindung && anschlussZins !== null ? { anschlussZins: Math.max(0, anschlussZins), ...(anschlussRate > 0 ? { anschlussRate: cent(anschlussRate) } : {}) } : {}),
		name: e.name.trim(),
		betrag: zahl(e.betrag),
		zins: zahl(e.zins),
		rate: zahl(e.rate),
		start: e.start,
		zinsbindung: e.zinsbindung,
		sonder: Math.max(0, zahl(e.sonder)),
		aufsKonto: e.aufsKonto,
		konto: gespeicherterName(e.konto),
		notiz: e.notiz.trim(),
		aktiv: e.aktiv,
	};
}
export const kreditAus = (k: KreditAngaben, id: string): Kredit => ({ id, ...k, betrag: cent(k.betrag), rate: cent(k.rate) });

/** What still stands in the way of saving */
export function kreditFehler(k: KreditAngaben, e: KreditEingabe): { feld: KreditFeld; text: string } | null {
	if (!k.name) return { feld: 'name', text: t`Bitte gib eine Bezeichnung ein.` };
	if (!(k.betrag > 0)) return { feld: 'betrag', text: t`Bitte gib die Summe ein, zum Beispiel 250.000.` };
	if (!(k.rate > 0)) return { feld: 'rate', text: t`Bitte gib die Rate oder die anfängliche Tilgung ein.` };
	const schluss = zahl(e.schluss);
	if (schluss < 0) return { feld: 'schluss', text: t`Bitte gib die Schlussrate als positiven Betrag ein.` };
	if (schluss && !k.schlussMonat) return { feld: 'schlussMonat', text: t`Bitte wähle, in welchem Monat die Schlussrate fällig ist.` };
	if (k.schlussMonat && ymToIdx(k.schlussMonat) <= ymToIdx(k.start)) return { feld: 'schlussMonat', text: t`Die Schlussrate muss nach der Auszahlung fällig sein.` };
	// With a final payment, the installment may cover just the interest (bullet loan)
	const zinsen = (k.betrag * k.zins) / 1200;
	if (!k.schlussMonat && k.rate <= zinsen) return { feld: 'rate', text: t`Die Rate muss höher sein als die Zinsen im ersten Monat (${eurC(zinsen)}), sonst wird der Kredit nie getilgt.` };
	if (zahl(e.anschlussZins) < 0) return { feld: 'anschlussZins', text: t`Bitte gib den Zins nach der Zinsbindung als positive Zahl ein.` };
	if (zahl(e.anschlussRate) < 0) return { feld: 'anschlussRate', text: t`Bitte gib die Rate nach der Zinsbindung als positiven Betrag ein.` };
	const danach = k.anschlussZins === undefined ? null : kreditPlan(k).anschluss;
	if (danach?.waechst) {
		return {
			feld: k.anschlussRate ? 'anschlussRate' : 'anschlussZins',
			text: t`Nach der Zinsbindung deckt die Rate (${eurC(danach.rate)}) nicht einmal die Zinsen (${eurC((danach.rest * danach.zins) / 1200)}), der Kredit würde nie getilgt. Tragt eine höhere Rate danach ein.`,
		};
	}
	return null;
}

/* ───────── Preview ───────── */

function nachDauer(n: number): string {
	const jahre = Math.floor(n / 12), monate = n % 12;
	if (n < 24) return plural(n, { one: 'nach einem Monat', other: 'nach # Monaten' });
	if (!monate) return plural(jahre, { one: 'nach # Jahr', other: 'nach # Jahren' });
	return plural(monate, { one: `nach ${jahre} Jahren und einem Monat`, other: `nach ${jahre} Jahren und # Monaten` });
}
function schlussText(q: Schlussrate, k: KreditAngaben, zinsen: number): string {
	const monat = monthLong(q.mi), dauer = nachDauer(q.mi - ymToIdx(k.start)), betrag = eur(q.betrag);
	const wann = q.rate > 0.005
		? t`Im ${monat}, ${dauer}, gehen die letzte Rate (${eur(q.rate)}) und die Schlussrate von ${betrag} ab.`
		: t`Im ${monat}, ${dauer}, geht statt der Rate die Schlussrate von ${betrag} ab.`;
	const text = `${wann} ${t`Zinsen insgesamt ${eur(zinsen)}.`}`;
	if (q.passt) return text;
	const eingetragen = eur(k.schluss);
	return k.sonder > 0 && q.betrag < k.schluss!
		? `${text} ${t`Durch die Sondertilgungen ist das weniger als die eingetragenen ${eingetragen}.`}`
		: `${text} ${t`Eingetragen sind ${eingetragen}, nach Summe, Zins und Rate ist dann aber so viel offen. Der Plan rechnet damit. Prüf die Angaben im Vertrag.`}`;
}
const offenText = (bis: number, rest: number): string => t`Am Ende der Zinsbindung im ${monthLong(bis)} sind noch ${eur(rest)} offen.`;
function anschlussText(bis: number, an: Anschluss, neueRate: boolean): string {
	const tilgung = an.rest > 0 ? ((an.rate * 12) / an.rest) * 100 - an.zins : 0;
	const zins = pctSatz(an.zins), rate = eur(an.rate);
	const danach = neueRate ? t`Danach rechnet der Plan mit ${zins} und einer Rate von ${rate}` : t`Danach rechnet der Plan mit ${zins} und der bisherigen Rate von ${rate}`;
	return `${offenText(bis, an.rest)} ${tilgung > 0 ? `${danach}, ${t`anfängliche Tilgung ${pctSatz(cent(tilgung))}`}` : danach}.`;
}

/** When the loan is paid off and what it costs, or that it is never paid off with this installment */
export function kreditVorschau(k: KreditAngaben, fehler: string | undefined): { text: string; warnung: string } {
	if (!rechenbar(k)) return { text: '', warnung: '' };
	const plan = kreditPlan(k), { schluss, anschluss, ende } = plan;
	if (plan.waechst && !schluss) return { text: '', warnung: fehler ?? t`Die Rate deckt nicht einmal die Zinsen.` };
	const teile: string[] = [];
	if (schluss) teile.push(schlussText(schluss, k, plan.zinsen));
	else if (ende === null) teile.push(t`In 100 Jahren nicht getilgt.`);
	else {
		teile.push(t`Getilgt im ${monthLong(ende)}, ${nachDauer(ende - plan.start)}.`, t`Zinsen insgesamt ${eur(plan.zinsen)}.`);
		if (k.schluss) teile.push(t`Bis zur Schlussrate ist damit nichts mehr offen, sie entfällt.`);
	}
	const bis = k.zinsbindung ? ymToIdx(k.zinsbindung) : null;
	if (bis !== null && anschluss) teile.push(anschlussText(bis, anschluss, !!k.anschlussRate));
	else if (bis !== null && (ende === null || bis < ende)) teile.push(offenText(bis, plan.restAm(bis)), t`Ohne Zins danach rechnet der Plan mit dem bisherigen weiter.`);
	return { text: teile.join(' '), warnung: '' };
}
