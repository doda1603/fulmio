import { t } from '@lingui/core/macro';
import { language } from './language';
import { SOURCE_LANGUAGE } from './languages';

/** An answer of the API that says no, see refuse() in backend/internal/api/errors.go */
export interface Refusal {
	error?: string;
	code?: string;
	/** Of fail(): the language `error` is in, German without it */
	lang?: string;
	/** Of refuseOver(): how many are allowed */
	limit?: number;
}

// What somebody can read before they have an account, and most of the older modules: the server sends a code
// and we have the text. A test compares the codes with the backend. Everything else the server says in the
// language of the account (fail() in errors.go, its texts are in backend/internal/i18n).
export const SERVER_TEXTS: Record<string, string | ((limit: number) => string)> = {
	session_over: t`Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.`,
	server_trouble: t`Der Server hat gerade ein Problem. Bitte später noch einmal.`,
	too_often: t`Das war gerade sehr oft. Bitte später noch einmal.`,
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
	push_service_unknown: t`Dieser Push-Dienst ist unbekannt.`,
	item_open: t`Der Artikel steht schon auf der Liste.`,
	item_done: t`Den Artikel gibt es schon unter den erledigten.`,
	item_name_open: t`Ein anderer Artikel mit diesem Namen steht schon auf der Liste.`,
	item_name_done: t`Ein anderer Artikel mit diesem Namen steht schon unter den erledigten.`,
	list_link_invalid: t`Der Einladungslink ist ungültig oder abgelaufen.`,
	list_member_already: t`Du bist schon Mitglied dieser Liste.`,
	list_gone: t`Diese Liste gibt es nicht mehr oder du bist kein Mitglied.`,
	template_gone: t`Diese Vorlage gibt es nicht mehr.`,
	too_many_templates: t`Mehr Vorlagen passen nicht auf diese Liste. Lösche zuerst eine alte.`,
	too_many_items: (limit) => t`Mehr als ${limit} Artikel passen nicht auf eine Liste. Lösch erst die erledigten.`,
	too_many_lists: (limit) => t`Mehr als ${limit} Listen gehen nicht. Lösch oder verlass erst eine andere.`,
	template_nameless: t`Die Vorlage braucht einen Namen.`,
	template_empty: t`Die Vorlage braucht mindestens eine Zutat.`,
	template_name_too_long: (limit) => t`Der Name darf höchstens ${limit} Zeichen haben.`,
	template_too_long: (limit) => t`Eine Vorlage fasst höchstens ${limit} Zutaten.`,
	ingredient_too_long: t`Eine Zutat ist zu lang.`,
	location_gone: t`Diesen Standort gibt es nicht mehr.`,
	meter_gone: t`Diesen Zähler gibt es nicht mehr.`,
	range_too_long: t`Der Zeitraum ist zu lang.`,
	too_many_locations: (limit) => t`Mehr als ${limit} Standorte lassen sich nicht speichern.`,
	too_many_meters: (limit) => t`Mehr als ${limit} Zähler lassen sich nicht speichern.`,
	too_many_prices: (limit) => t`Mehr als ${limit} Preise je Zähler lassen sich nicht speichern.`,
	too_many_readings: (limit) => t`Mehr als ${limit} Ablesungen lassen sich nicht speichern.`
};

/**
 * What to tell somebody about a refusal. A sentence in another language than the one on screen gives way to
 * the fallback: it says less, but it can be read.
 */
export function serverText(refusal: Refusal | null | undefined, fallback: string, into = language): string {
	const text = refusal?.code ? SERVER_TEXTS[refusal.code] : undefined;
	const known = typeof text === 'function' ? text(refusal?.limit ?? 0) : text;
	return known || (into === (refusal?.lang ?? SOURCE_LANGUAGE) && refusal?.error) || fallback;
}
