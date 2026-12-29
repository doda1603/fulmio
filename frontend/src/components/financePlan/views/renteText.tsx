/** Sentences about retirement, used by the goals and pension tabs and by the tooltip in the pension chart */
import type { ReactNode } from 'react';
import { eur, monthLong, monthShort, pctSatz } from '$lib/financePlan/format';
import { ABSCHLAG, ZUSCHLAG } from '$lib/financePlan/gesetzlicheRente';
import type { EtappenErgebnis, RenteErgebnis, RenteFrueh, RentePlan, RentePlanPerson } from '$lib/financePlan/simulate';
import { Zeichen } from '../Zeichen';

type Name = (w: number | string) => string;

export const alterIm = (x: RentePlanPerson, mi: number) => Math.floor((mi - x.geb) / 12);
export const altersMonate = (m: number) => (m % 12 ? `${Math.floor(m / 12)} J. ${m % 12} M.` : `${m / 12}`);

const monateText = (n: number) => (n % 12 ? `${n} ${n === 1 ? 'Monat' : 'Monate'}` : `${n / 12} ${n === 12 ? 'Jahr' : 'Jahre'}`);
/** Deduction (positive) or supplement (negative) in percent, without rounding residue: 48 months are 14.4 % */
const prozent = (monate: number) => Math.round(monate * (monate > 0 ? ABSCHLAG : ZUSCHLAG) * 1000) / 10;

/** Statutory pension: what the chosen start costs or gains, as a sentence below the details */
export function gesetzlichSatz(x: RentePlanPerson): ReactNode {
	const g = x.gesetzlich;
	if (!g || !(x.netto > 0)) return null;
	let was = 'Ohne Abschlag';
	if (g.frei45) was = 'Ohne Abschlag dank 45 Beitragsjahren';
	else if (g.monate > 0) was = `${pctSatz(prozent(g.monate))} Abschlag für ${monateText(g.monate)} früher`;
	else if (g.monate < 0) was = `${pctSatz(-prozent(g.monate))} Zuschlag für ${monateText(-g.monate)} später`;
	if (g.basis < x.netto - 0.5) was += ', dazu fehlen Beiträge';
	else if (g.basis > x.netto + 0.5) was += ', dazu weitere Beiträge';
	return (
		<>
			{was}: <b>{eur(x.rente)}</b>
			{Math.abs(x.rente - x.netto) < 0.5 ? '' : ` statt ${eur(x.netto)}`} im Monat.
			{g.renteAb > x.ab && ` Rente gibt es frühestens mit 63, bis ${monthLong(g.renteAb - 1)} lebt ihr vom Ersparten.`}
		</>
	);
}

/** " (−14,4 %)" for the short version of the details, empty without a deduction or supplement */
export function gesetzlichKurz(x: RentePlanPerson): string {
	const g = x.gesetzlich;
	if (!g || g.frei45 || g.monate === 0) return '';
	return ` (${g.monate > 0 ? '−' : '+'}${pctSatz(Math.abs(prozent(g.monate)))})`;
}

/** ", Rente ab Jun 2038", when the statutory pension only begins after work has ended */
export const renteAbText = (p: { ab: number; renteAb?: number }) => (p.renteAb !== undefined && p.renteAb > p.ab ? `, Rente ab ${monthShort(p.renteAb)}` : '');

/** "Anna 83, Ben 81": who is still alive in this month, with age */
export const wieAlt = (rp: RentePlan, mi: number, name: Name) =>
	rp.pers
		.filter((x) => mi <= x.ende)
		.map((x) => `${name(x.w)} ${alterIm(x, mi)}`)
		.join(', ');

export const alterDann = (rp: RentePlan, mi: number, name: Name) => {
	const a = wieAlt(rp, mi, name);
	return a ? ` (Alter dann: ${a})` : '';
};

/** Earliest start of the pension as a sentence */
function fruehSatz(f: RenteFrueh, name: Name): ReactNode {
	if ('nie' in f) return 'Auch mit einem späteren Rentenbeginn reicht das Geld nicht bis zum Lebensende.';
	// If the statutory pension only starts later (at 63 at the earliest), the month is the start of retirement
	const luecke = f.pers.some((p) => renteAbText(p));
	const wer = f.pers.map((p) => `${name(p.w)} mit ${altersMonate(p.monate)}${renteAbText(p)}`).join(luecke ? '; ' : ', ');
	if (f.sofort) return `Rechnerisch könntet ihr schon ab ${monthLong(f.mi)} ${luecke ? 'aufhören zu arbeiten' : 'in Rente gehen'} (${wer}).`;
	if (f.d === 0) return 'Früher als geplant geht es nicht: Das ist genau der früheste mögliche Monat.';
	return (
		<>
			{f.d < 0 ? `Frühestens möglich: ${luecke ? 'Ruhestand' : 'Rente'} ab` : 'Ohne mehr zu sparen klappt es ab'} <b>{monthLong(f.mi)}</b> ({wer}).
		</>
	);
}

/** „Mit 120 € mehr pro Monat ab Januar 2027 klappt es rechtzeitig.“ */
export const mehrSatz = (e: EtappenErgebnis, ende = 'klappt es rechtzeitig.'): ReactNode => (
	<>
		Mit <b>{eur(Math.ceil(e.extra!))} mehr pro Monat</b> ab {monthLong(e.extraAb!)} {ende}
	</>
);

/** Status lines of the automatic goal "Rente" */
export function renteZeilen(e: EtappenErgebnis, R: RenteErgebnis, name: Name): ReactNode[] {
	const was = R.istMi !== null ? 'Ist-Stand' : 'Prognose';
	const zeilen: ReactNode[] = [];
	if (e.ok)
		zeilen.push(
			<>
				<Zeichen name="ok" />
				Das reicht. {was} Ende {monthLong(e.t)}: <b>{eur(e.wert)}</b>, nötig sind {eur(e.ziel)}. Also {eur(e.puffer)} Puffer.
			</>
		);
	else {
		zeilen.push(
			<>
				<Zeichen name="warn" />
				Es fehlen voraussichtlich <b>{eur(e.luecke ?? -e.puffer!)}</b>. {was} Ende {monthLong(e.t)}: {eur(e.wert)}.
			</>
		);
		if (e.extra) zeilen.push(mehrSatz(e));
		if (R.knappMi !== null) zeilen.push(`Ohne Änderung reicht das Geld nur bis ${monthLong(R.knappMi - 1)}${alterDann(R.rp, R.knappMi, name)}.`);
	}
	if (R.frueh) zeilen.push(fruehSatz(R.frueh, name));
	return zeilen;
}
