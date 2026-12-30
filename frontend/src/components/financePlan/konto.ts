import { t } from '@lingui/core/macro';
import { OldCode, WrongCode } from '$lib/account/accountKeys';
import { accountHere, accountKeys } from '$lib/account/here';
import type { Konto } from '$lib/financePlan/speicher';

/** The account of this person, in the words of the storage */
export function kontoVon(who: { id: string; username: string }): Konto {
	const inWorten = (e: unknown): never => {
		if (e instanceof OldCode) throw new Error(t`Dieser Code ist von früher und rettet nur dein Konto. Gesucht ist einer, der mit FULMIO beginnt.`);
		throw e instanceof WrongCode ? new Error(t`Der Code passt nicht. Vergleich ihn noch einmal Zeichen für Zeichen.`) : e;
	};
	return {
		async schluessel() {
			const hier = await accountHere(who.id);
			return hier && { key: { id: hier.id, raw: hier.raw }, fruehere: hier.earlier ?? [], mitCode: hier.coded };
		},
		oeffnen: (passwort) => accountKeys.open(who, passwort),
		oeffnenMitCode: (passwort, code) => accountKeys.openWithCode(who, passwort, code).catch(inWorten),
		neuAnfangen: (passwort, code) => accountKeys.beginAnew(who, passwort, code),
		neuerCode: accountKeys.newCode,
		codeSetzen: (passwort, code) => accountKeys.setCode(who, passwort, code),
	};
}
