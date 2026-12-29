import { eur, eurC, fmtInput, fmtSatz, idxToYm, monthLong, nowIdx, parseNum, pctSatz, ymToIdx } from '$lib/financePlan/format';
import { anfangsTilgung, kreditPlan, rateFuerTilgung, schlussBetrag, schlussMonatFuer, type Anschluss, type Schlussrate } from '$lib/financePlan/kredit';
import type { Kredit } from '$lib/financePlan/model';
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
	if (!k) return { ...leer, name: '', betrag: '', zins: '', rate: '', start: idxToYm(Math.max(nowIdx(), ymToIdx(startmonat))), aufsKonto: false, konto: 'Fixkostenkonto', notiz: '', aktiv: true };
	const { name, start, aufsKonto, schlussMonat = null, zinsbindung, konto, notiz, aktiv } = k;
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
		konto,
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
		konto: e.konto.trim(),
		notiz: e.notiz.trim(),
		aktiv: e.aktiv,
	};
}
export const kreditAus = (k: KreditAngaben, id: string): Kredit => ({ id, ...k, betrag: cent(k.betrag), rate: cent(k.rate) });

/** What still stands in the way of saving */
export function kreditFehler(k: KreditAngaben, e: KreditEingabe): { feld: KreditFeld; text: string } | null {
	if (!k.name) return { feld: 'name', text: 'Bitte gib eine Bezeichnung ein.' };
	if (!(k.betrag > 0)) return { feld: 'betrag', text: 'Bitte gib die Summe ein, zum Beispiel 250.000.' };
	if (!(k.rate > 0)) return { feld: 'rate', text: 'Bitte gib die Rate oder die anfängliche Tilgung ein.' };
	const schluss = zahl(e.schluss);
	if (schluss < 0) return { feld: 'schluss', text: 'Bitte gib die Schlussrate als positiven Betrag ein.' };
	if (schluss && !k.schlussMonat) return { feld: 'schlussMonat', text: 'Bitte wähle, in welchem Monat die Schlussrate fällig ist.' };
	if (k.schlussMonat && ymToIdx(k.schlussMonat) <= ymToIdx(k.start)) return { feld: 'schlussMonat', text: 'Die Schlussrate muss nach der Auszahlung fällig sein.' };
	// With a final payment, the installment may cover just the interest (bullet loan)
	const zinsen = (k.betrag * k.zins) / 1200;
	if (!k.schlussMonat && k.rate <= zinsen) return { feld: 'rate', text: `Die Rate muss höher sein als die Zinsen im ersten Monat (${eurC(zinsen)}), sonst wird der Kredit nie getilgt.` };
	if (zahl(e.anschlussZins) < 0) return { feld: 'anschlussZins', text: 'Bitte gib den Zins nach der Zinsbindung als positive Zahl ein.' };
	if (zahl(e.anschlussRate) < 0) return { feld: 'anschlussRate', text: 'Bitte gib die Rate nach der Zinsbindung als positiven Betrag ein.' };
	const danach = k.anschlussZins === undefined ? null : kreditPlan(k).anschluss;
	if (danach?.waechst) {
		return {
			feld: k.anschlussRate ? 'anschlussRate' : 'anschlussZins',
			text: `Nach der Zinsbindung deckt die Rate (${eurC(danach.rate)}) nicht einmal die Zinsen (${eurC((danach.rest * danach.zins) / 1200)}), der Kredit würde nie getilgt. Tragt eine höhere Rate danach ein.`,
		};
	}
	return null;
}

/* ───────── Preview ───────── */

function dauer(n: number): string {
	const j = Math.floor(n / 12), m = n % 12;
	if (n < 24) return n === 1 ? 'einem Monat' : `${n} Monaten`;
	return `${j} Jahren${m ? ` und ${m === 1 ? 'einem Monat' : m + ' Monaten'}` : ''}`;
}
function schlussText(q: Schlussrate, k: KreditAngaben, zinsen: number): string {
	const wann = `Im ${monthLong(q.mi)}, nach ${dauer(q.mi - ymToIdx(k.start))},`;
	const was = q.rate > 0.005 ? `gehen die letzte Rate (${eur(q.rate)}) und die Schlussrate von ${eur(q.betrag)} ab.` : `geht statt der Rate die Schlussrate von ${eur(q.betrag)} ab.`;
	const text = `${wann} ${was} Zinsen insgesamt ${eur(zinsen)}.`;
	if (q.passt) return text;
	return k.sonder > 0 && q.betrag < k.schluss!
		? `${text} Durch die Sondertilgungen ist das weniger als die eingetragenen ${eur(k.schluss)}.`
		: `${text} Eingetragen sind ${eur(k.schluss)}, nach Summe, Zins und Rate ist dann aber so viel offen. Der Plan rechnet damit. Prüf die Angaben im Vertrag.`;
}
function anschlussText(bis: number, an: Anschluss, neueRate: boolean): string {
	const tilgung = an.rest > 0 ? ((an.rate * 12) / an.rest) * 100 - an.zins : 0;
	return `Am Ende der Zinsbindung im ${monthLong(bis)} sind noch ${eur(an.rest)} offen. Danach rechnet der Plan mit ${pctSatz(an.zins)} und ${neueRate ? 'einer Rate von' : 'der bisherigen Rate von'} ${eur(an.rate)}${tilgung > 0 ? `, anfängliche Tilgung ${pctSatz(cent(tilgung))}` : ''}.`;
}

/** When the loan is paid off and what it costs, or that it is never paid off with this installment */
export function kreditVorschau(k: KreditAngaben, fehler: string | undefined): { text: string; warnung: string } {
	if (!rechenbar(k)) return { text: '', warnung: '' };
	const plan = kreditPlan(k), { schluss, anschluss, ende } = plan;
	if (plan.waechst && !schluss) return { text: '', warnung: fehler ?? 'Die Rate deckt nicht einmal die Zinsen.' };
	const teile: string[] = [];
	if (schluss) teile.push(schlussText(schluss, k, plan.zinsen));
	else if (ende === null) teile.push('In 100 Jahren nicht getilgt.');
	else {
		teile.push(`Getilgt im ${monthLong(ende)}, nach ${dauer(ende - plan.start)}. Zinsen insgesamt ${eur(plan.zinsen)}.`);
		if (k.schluss) teile.push('Bis zur Schlussrate ist damit nichts mehr offen, sie entfällt.');
	}
	const bis = k.zinsbindung ? ymToIdx(k.zinsbindung) : null;
	if (bis !== null && anschluss) teile.push(anschlussText(bis, anschluss, !!k.anschlussRate));
	else if (bis !== null && (ende === null || bis < ende)) teile.push(`Am Ende der Zinsbindung im ${monthLong(bis)} sind noch ${eur(plan.restAm(bis))} offen. Ohne Zins danach rechnet der Plan mit dem bisherigen weiter.`);
	return { text: teile.join(' '), warnung: '' };
}
