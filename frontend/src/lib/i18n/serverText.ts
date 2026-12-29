import { t } from '@lingui/core/macro';
import { language } from './language';
import { SOURCE_LANGUAGE } from './languages';

/** An answer of the API that says no, see refuse() in backend/internal/api/errors.go */
export interface Refusal {
	error?: string;
	code?: string;
}

// The server knows no languages, it sends a code and we have the text. A test compares the codes with the backend.
export const SERVER_TEXTS: Record<string, string> = {
	too_many_logins: t`Zu viele Anmeldeversuche. Bitte versuch es später noch einmal.`,
	too_many_logins_account: t`Zu viele Anmeldeversuche für dieses Konto. Bitte warte eine Stunde oder setz das Passwort mit deinem Recovery-Code zurück.`,
	wrong_login: t`Benutzername oder Passwort stimmt nicht.`,
	too_many_registrations: t`Zu viele Registrierungen. Bitte versuch es später noch einmal.`,
	registrations_full: t`Gerade sind zu viele Registrierungen offen. Bitte in ein paar Minuten noch einmal.`,
	username_invalid: t`Der Benutzername braucht 3 bis 20 Zeichen: Buchstaben, Ziffern, Unterstrich.`,
	username_refused: t`Dieser Benutzername geht nicht, bitte wähle einen anderen.`,
	username_taken: t`Dieser Benutzername ist schon vergeben.`,
	username_missing: t`Bitte gib deinen Benutzernamen ein.`,
	password_short: t`Das Passwort braucht mindestens 8 Zeichen.`,
	password_missing: t`Bitte gib dein Passwort ein.`,
	password_wrong: t`Das Passwort stimmt nicht.`,
	passwords_missing: t`Bitte gib dein altes und dein neues Passwort ein.`,
	old_password_wrong: t`Das alte Passwort stimmt nicht.`,
	too_many_passwords: t`Zu viele Versuche. Bitte warte eine Viertelstunde.`,
	too_many_attempts: t`Zu viele Versuche. Bitte versuch es später noch einmal.`,
	challenge_failed: t`Der Sicherheitscheck hat nicht geklappt. Bitte versuch es noch einmal.`,
	invite_invalid: t`Der Einladungslink ist ungültig oder abgelaufen.`,
	recovery_code_missing: t`Bitte gib deinen Recovery-Code ein.`,
	recovery_wrong: t`Benutzername oder Recovery-Code stimmt nicht.`,
	recovery_none: t`Für dieses Konto gibt es keinen Recovery-Code.`,
	recovery_failed: t`Das Passwort konnte nicht geändert werden, dein Code gilt weiter.`,
	only_admin: t`Du bist der einzige Admin. Mach zuerst jemand anderen zum Admin, sonst kann niemand die App verwalten.`,
	account_half_deleted: t`Dein Konto ließ sich nicht ganz löschen. Bitte versuch es noch einmal.`,
	consent_changed: t`Der Text hat sich geändert. Lade die App neu und lies ihn noch einmal.`,
	device_gone: t`Dieses Gerät ist nicht mehr angemeldet.`,
	push_service_unknown: t`Dieser Push-Dienst ist unbekannt.`
};

/**
 * What to tell somebody about a refusal. Not every answer has a code yet, those without one are German:
 * in another language the fallback says less, but it can be read.
 */
export function serverText(refusal: Refusal | null | undefined, fallback: string, into = language): string {
	const known = refusal?.code && SERVER_TEXTS[refusal.code];
	return known || (into === SOURCE_LANGUAGE && refusal?.error) || fallback;
}
