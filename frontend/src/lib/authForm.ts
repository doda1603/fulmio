// Rules and helpers for sign-in, registration and password recovery, without UI.
// The username rule mirrors usernameRegex in backend/internal/api/auth_handler.go.
import { t } from '@lingui/core/macro';
import type { ModulePermissions } from './authService';
import { SELECTABLE_MODULES, type SelectableModuleKey } from './moduleCatalog';
import { PASSWORD_MIN, passwordIssue, type PasswordIssue } from './passwordRules';

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

export type UsernameIssue = 'empty' | 'chars' | 'length';

/** First problem with a new username, or null if the server will accept it. */
export function usernameIssue(raw: string): UsernameIssue | null {
	const name = raw.trim();
	if (!name) return 'empty';
	if (!/^[a-zA-Z0-9_]+$/.test(name)) return 'chars';
	if (name.length < USERNAME_MIN || name.length > USERNAME_MAX) return 'length';
	return null;
}

export const USERNAME_MESSAGES: Record<UsernameIssue, string> = {
	empty: t`Wähle einen Benutzernamen.`,
	chars: t`Nur Buchstaben ohne Umlaute, Ziffern und Unterstrich.`,
	length: t`${USERNAME_MIN} bis ${USERNAME_MAX} Zeichen.`
};

const PASSWORD_MESSAGES: Record<PasswordIssue, string> = {
	short: t`Das Passwort braucht mindestens ${PASSWORD_MIN} Zeichen.`,
	name: t`Darin steckt fast nur dein Benutzername. Nimm etwas anderes, zum Beispiel drei Wörter hintereinander.`,
	common: t`Das wird als Erstes ausprobiert. Nimm etwas anderes, zum Beispiel drei Wörter hintereinander.`,
	simple: t`Das ist leicht zu erraten. Nimm etwas anderes, zum Beispiel drei Wörter hintereinander.`
};

export interface PasswordState {
	/** Both fields filled and equal */
	matches: boolean;
	/** The repeat field contradicts the password: it differs and is not just a prefix still being typed */
	mismatch: boolean;
}

export function passwordState(password: string, repeat: string): PasswordState {
	const matches = repeat.length > 0 && password === repeat;
	const typingPrefix = repeat.length < password.length && password.startsWith(repeat);
	return { matches, mismatch: repeat.length > 0 && !matches && !typingPrefix };
}

/** What speaks against a new password, or null. */
export function weakness(password: string, username?: string): string | null {
	const issue = passwordIssue(password, username);
	return issue && PASSWORD_MESSAGES[issue];
}

/** Message for the first invalid field of a new password, or null. */
export function newPasswordError(password: string, repeat: string, username?: string): string | null {
	return weakness(password, username) ?? (password === repeat ? null : t`Die Passwörter stimmen nicht überein.`);
}

/** Line below a field. Tone ok and error add an icon and colour. */
export interface FieldHint {
	text: string;
	tone: 'muted' | 'ok' | 'error';
}

/** `asked`: the field was left or the form sent. Before that nobody is told off for a half typed name. */
export function usernameHint(raw: string, asked: boolean): FieldHint {
	const issue = usernameIssue(raw);
	if (issue && (issue === 'chars' || asked)) return { text: USERNAME_MESSAGES[issue], tone: 'error' };
	return { text: t`${USERNAME_MIN} bis ${USERNAME_MAX} Zeichen: Buchstaben, Ziffern, Unterstrich`, tone: issue ? 'muted' : 'ok' };
}

export function passwordHint(password: string, asked: boolean, username?: string): FieldHint {
	const issue = passwordIssue(password, username);
	// Long enough and still no good: that has to be said right away, otherwise it looks finished
	if (issue && issue !== 'short') return { text: PASSWORD_MESSAGES[issue], tone: 'error' };
	return { text: t`Mindestens ${PASSWORD_MIN} Zeichen, am besten drei Wörter`, tone: issue ? (asked ? 'error' : 'muted') : 'ok' };
}

/** Nothing to say while the repeated password may still become the same. */
export function repeatHint(password: string, repeat: string, asked: boolean): FieldHint | undefined {
	const { matches, mismatch } = passwordState(password, repeat);
	if (matches) return { text: t`Stimmt überein`, tone: 'ok' };
	if (mismatch || (asked && repeat !== password)) return { text: repeat ? t`Stimmt nicht überein` : t`Bitte noch einmal eingeben`, tone: 'error' };
	return undefined;
}

/** All selectable modules as permissions. */
export function enabledModulesFrom(selected: Partial<Record<string, boolean>>): ModulePermissions {
	const modules = {} as ModulePermissions;
	for (const { key } of SELECTABLE_MODULES) modules[key] = !!selected[key];
	return modules;
}

/** Selection to start with: everything, or only what an invite grants. */
export function initialSelection(invited?: string[]): Record<SelectableModuleKey, boolean> {
	return Object.fromEntries(
		SELECTABLE_MODULES.map((m) => [m.key, invited ? invited.includes(m.key) : true])
	) as Record<SelectableModuleKey, boolean>;
}

/**
 * Text for a failed auth request. fetch rejects with a TypeError ("Failed to fetch",
 * "Load failed") when the server is unreachable; the backend's own messages are German.
 */
export function authErrorMessage(error: unknown, fallback: string): string {
	if (error instanceof TypeError) return t`Keine Verbindung zum Server. Prüfe dein Netz und versuch es gleich noch einmal.`;
	if (error instanceof Error && error.message) return error.message;
	return fallback;
}

/** Runs a request of the sign-in screen. The answer is what went wrong, null if nothing did. */
export async function authProblem(request: () => Promise<void>, fallback: string): Promise<string | null> {
	try {
		await request();
		return null;
	} catch (error) {
		return authErrorMessage(error, fallback);
	}
}

export type InstallPlatform = 'ios' | 'android' | 'desktop';

/** Chromium's beforeinstallprompt event */
export interface InstallPromptEvent extends Event {
	prompt: () => Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** iPadOS reports itself as a Mac; only the touch points give it away. */
export function installPlatform(userAgent: string, maxTouchPoints = 0): InstallPlatform {
	if (/iPad|iPhone|iPod/.test(userAgent)) return 'ios';
	if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return 'ios';
	if (/Android/.test(userAgent)) return 'android';
	return 'desktop';
}

/**
 * `autocomplete` of the username next to a new password. Brave (reproduced in 1.101.68) quits
 * as a whole on the third letter if the name starts like one in the saved addresses: it adds its
 * "New Email Alias" to the address suggestions, and Chromium allows nothing else among them.
 * With `off` there are no such suggestions, its password manager still finds the name. Everywhere
 * else the field stays `username`, that is how iOS recognises it. Brave on iOS is WebKit.
 * https://github.com/brave/brave-browser/issues/63176, can go once that is fixed.
 */
export function newUsernameAutoComplete(browser: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): 'username' | 'off' {
	return 'brave' in browser && installPlatform(browser.userAgent, browser.maxTouchPoints) !== 'ios' ? 'off' : 'username';
}

/**
 * Registration proof of work: the smallest nonce whose SHA-256 of `challenge:nonce` starts
 * with `difficulty` hex zeros (see verifyPoW in the backend). Yields to the UI between batches.
 */
export async function solveProofOfWork(
	challenge: string,
	difficulty: number,
	batch = 5000
): Promise<number> {
	const prefix = '0'.repeat(difficulty);
	const encoder = new TextEncoder();
	let nonce = 0;
	for (;;) {
		const end = nonce + batch;
		for (; nonce < end; nonce++) {
			const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${challenge}:${nonce}`));
			if (toHex(new Uint8Array(digest)).startsWith(prefix)) return nonce;
		}
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

function toHex(bytes: Uint8Array): string {
	let out = '';
	for (const b of bytes) out += b.toString(16).padStart(2, '0');
	return out;
}
