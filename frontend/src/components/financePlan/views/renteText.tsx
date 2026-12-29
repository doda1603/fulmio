/** Sentences about retirement, used by the goals and pension tabs and by the tooltip in the pension chart */
import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { eur, monthLong, monthShort, pctSatz } from '$lib/financePlan/format';
import { ABSCHLAG, ZUSCHLAG } from '$lib/financePlan/gesetzlicheRente';
import type { EtappenErgebnis, RenteErgebnis, RenteFrueh, RentePlan, RentePlanPerson } from '$lib/financePlan/simulate';
import { Zeichen } from '../Zeichen';

type Name = (w: number | string) => string;

export const alterIm = (x: RentePlanPerson, mi: number) => Math.floor((mi - x.geb) / 12);
export const altersMonate = (m: number) => (m % 12 ? t`${Math.floor(m / 12)} J. ${m % 12} M.` : `${m / 12}`);

/** "Anna mit 67" */
export const mitAlter = (wer: string, alter: number | string) => t`${wer} mit ${alter}`;

const monateText = (n: number) => (n % 12 ? plural(n, { one: '# Monat', other: '# Monate' }) : plural(n / 12, { one: '# Jahr', other: '# Jahre' }));
/** Deduction (positive) or supplement (negative) in percent, without rounding residue: 48 months are 14.4 % */
const prozent = (monate: number) => Math.round(monate * (monate > 0 ? ABSCHLAG : ZUSCHLAG) * 1000) / 10;

function abschlagText(g: NonNullable<RentePlanPerson['gesetzlich']>): string {
	if (g.frei45) return t`Ohne Abschlag dank 45 Beitragsjahren`;
	if (g.monate > 0) return t`${pctSatz(prozent(g.monate))} Abschlag für ${monateText(g.monate)} früher`;
	if (g.monate < 0) return t`${pctSatz(-prozent(g.monate))} Zuschlag für ${monateText(-g.monate)} später`;
	return t`Ohne Abschlag`;
}

/** Statutory pension: what the chosen start costs or gains, as a sentence below the details */
export function gesetzlichSatz(x: RentePlanPerson): ReactNode {
	const g = x.gesetzlich;
	if (!g || !(x.netto > 0)) return null;
	const was = [abschlagText(g)];
	if (g.basis < x.netto - 0.5) was.push(t`dazu fehlen Beiträge`);
	else if (g.basis > x.netto + 0.5) was.push(t`dazu weitere Beiträge`);
	const rente = eur(x.rente), netto = eur(x.netto);
	return (
		<>
			{was.join(', ')}:{' '}
			{Math.abs(x.rente - x.netto) < 0.5 ? (
				<Trans>
					<b>{rente}</b> im Monat.
				</Trans>
			) : (
				<Trans>
					<b>{rente}</b> statt {netto} im Monat.
				</Trans>
			)}
			{g.renteAb > x.ab && <> {t`Rente gibt es frühestens mit 63, bis ${monthLong(g.renteAb - 1)} lebt ihr vom Ersparten.`}</>}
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
export function renteAbText(p: { ab: number; renteAb?: number }): string {
	if (p.renteAb === undefined || p.renteAb <= p.ab) return '';
	const monat = monthShort(p.renteAb);
	return `, ${t({ message: `Rente ab ${monat}`, context: 'after a comma' })}`;
}

/** "Anna 83, Ben 81": who is still alive in this month, with age */
const wieAlt = (rp: RentePlan, mi: number, name: Name) =>
	rp.pers
		.filter((x) => mi <= x.ende)
		.map((x) => `${name(x.w)} ${alterIm(x, mi)}`)
		.join(', ');

/** "März 2061 (Alter dann: Anna 83, Ben 81)": last month with enough money, `mi` is the first without */
export const letzterMonat = (rp: RentePlan, mi: number, name: Name) => {
	const monat = monthLong(mi - 1), a = wieAlt(rp, mi, name);
	return a ? `${monat} (${t`Alter dann: ${a}`})` : monat;
};

/** Earliest start of the pension as a sentence */
function fruehSatz(f: RenteFrueh, name: Name): ReactNode {
	if ('nie' in f) return t`Auch mit einem späteren Rentenbeginn reicht das Geld nicht bis zum Lebensende.`;
	// If the statutory pension only starts later (at 63 at the earliest), the month is the start of retirement
	const luecke = f.pers.some((p) => renteAbText(p));
	const wer = f.pers.map((p) => mitAlter(name(p.w), altersMonate(p.monate)) + renteAbText(p)).join(luecke ? '; ' : ', ');
	const monat = monthLong(f.mi);
	if (f.sofort) return luecke ? t`Rechnerisch könntet ihr schon ab ${monat} aufhören zu arbeiten (${wer}).` : t`Rechnerisch könntet ihr schon ab ${monat} in Rente gehen (${wer}).`;
	if (f.d === 0) return t`Früher als geplant geht es nicht: Das ist genau der früheste mögliche Monat.`;
	if (f.d > 0)
		return (
			<Trans>
				Ohne mehr zu sparen klappt es ab <b>{monat}</b> ({wer}).
			</Trans>
		);
	return luecke ? (
		<Trans>
			Frühestens möglich: Ruhestand ab <b>{monat}</b> ({wer}).
		</Trans>
	) : (
		<Trans>
			Frühestens möglich: Rente ab <b>{monat}</b> ({wer}).
		</Trans>
	);
}

/** „Mit 120 € mehr pro Monat ab Januar 2027 klappt es rechtzeitig.“ */
export function mehrSatz(e: EtappenErgebnis, rechtzeitig = true): ReactNode {
	const betrag = eur(Math.ceil(e.extra!)), monat = monthLong(e.extraAb!);
	return rechtzeitig ? (
		<Trans>
			Mit <b>{betrag} mehr pro Monat</b> ab {monat} klappt es rechtzeitig.
		</Trans>
	) : (
		<Trans>
			Mit <b>{betrag} mehr pro Monat</b> ab {monat} klappt es.
		</Trans>
	);
}

/** Status lines of the automatic goal "Rente" */
export function renteZeilen(e: EtappenErgebnis, R: RenteErgebnis, name: Name): ReactNode[] {
	const ist = R.istMi !== null;
	const ende = monthLong(e.t), wert = eur(e.wert);
	const zeilen: ReactNode[] = [];
	if (e.ok) {
		const ziel = eur(e.ziel), puffer = eur(e.puffer);
		zeilen.push(
			<>
				<Zeichen name="ok" />
				{ist ? (
					<Trans>
						Das reicht. Ist-Stand Ende {ende}: <b>{wert}</b>, nötig sind {ziel}. Also {puffer} Puffer.
					</Trans>
				) : (
					<Trans>
						Das reicht. Prognose Ende {ende}: <b>{wert}</b>, nötig sind {ziel}. Also {puffer} Puffer.
					</Trans>
				)}
			</>
		);
	} else {
		const luecke = eur(e.luecke ?? -e.puffer!);
		zeilen.push(
			<>
				<Zeichen name="warn" />
				<Trans>
					Es fehlen voraussichtlich <b>{luecke}</b>.
				</Trans>{' '}
				{ist ? t`Ist-Stand Ende ${ende}: ${wert}.` : t`Prognose Ende ${ende}: ${wert}.`}
			</>
		);
		if (e.extra) zeilen.push(mehrSatz(e));
		if (R.knappMi !== null) zeilen.push(t`Ohne Änderung reicht das Geld nur bis ${letzterMonat(R.rp, R.knappMi, name)}.`);
	}
	if (R.frueh) zeilen.push(fruehSatz(R.frueh, name));
	return zeilen;
}
