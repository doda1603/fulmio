import { t } from '@lingui/core/macro';
import { config } from '../config';
import { serverText, type Refusal } from '../i18n/serverText';
import { Moved, type AccountApi } from './accountKeys';

/** An answer that says no, with a sentence for the person in front of the screen */
export class Refused extends Error {
	constructor(
		readonly status: number,
		readonly code: string | undefined,
		message: string
	) {
		super(message);
	}
}

/** Sends to the part of the API about accounts. `headers` say who somebody is, once that is known. */
export async function askAccount<T>(path: string, method: 'POST' | 'PUT', body: unknown, headers: Record<string, string> = {}, fallback = t`Das hat nicht geklappt. Bitte versuch es noch einmal.`): Promise<T> {
	const response = await fetch(`${config.apiBaseUrl}/auth/${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
	const answer = (await response.json().catch(() => ({}))) as T & Refusal;
	if (response.ok) return answer;
	if (answer.code === 'keys_moved') throw new Moved();
	throw new Refused(response.status, answer.code, serverText(answer, fallback));
}

export const accountApi = (headers: () => Record<string, string>): AccountApi => ({
	salt: (username) => askAccount('salt', 'POST', { username }),
	open: (proof, next) => askAccount('keys/open', 'POST', { proof, next }, headers()),
	put: (body) => askAccount('keys', 'PUT', body, headers()),
	rewrap: (body) => askAccount('keys/password', 'PUT', body, headers()),
	setCode: (body) => askAccount('generate-recovery', 'POST', body, headers(), t`Recovery-Code konnte nicht erstellt werden`),
	changePassword: (body) => askAccount('change-password', 'PUT', body, headers(), t`Passwort konnte nicht geändert werden`),
	openRecovery: (body) => askAccount('recover/open', 'POST', body, {}, t`Passwort-Wiederherstellung fehlgeschlagen`),
	recover: (body) => askAccount('recover', 'POST', body, {}, t`Passwort-Wiederherstellung fehlgeschlagen`)
});
