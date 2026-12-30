/**
 * Whether a new password is easy to guess. It protects the messages too, and whoever has a copy of the
 * database can try as many as they like. The server never sees one, so nobody but the device can say it.
 */

export const PASSWORD_MIN = 10;

export type PasswordIssue = 'short' | 'name' | 'common' | 'simple';

/** What people take first, in German and English. Digits and signs around them do not help, whoever guesses tries those too. */
const COMMON = new Set(
	`passwort password kennwort geheim secret hallo hello willkommen welcome admin administrator master login letmein lassmichrein
	qwertz qwerty qwertzuiop qwertyuiop asdfghjkl yxcvbnm zxcvbnm asdf iloveyou ichliebedich liebe love schatz schatzi sonnenschein sunshine
	princess prinzessin dragon drache monkey football fussball baseball superman batman starwars pokemon michael daniel thomas andreas
	schalke bayern dortmund borussia hamburg berlin muenchen munchen deutschland germany sommer winter fruehling fruhling herbst summer
	computer internet fulmio superapp test testtest changeme default user benutzer abc abcdef freedom shadow whatever trustno killer`.split(/\s+/)
);

/** Rows of a keyboard and the usual orders */
const RUNS = ['01234567890', '09876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertzuiopü', 'qwertyuiop', 'asdfghjklöä', 'yxcvbnm', 'zxcvbnm'];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').replace(/ß/g, 'ss');
const bare = (text: string) => text.replace(/[^a-z]/g, '');
/** "ha" for "hahaha" */
const once = (text: string) => /^(.+?)\1+$/.exec(text)?.[1] ?? text;

/** How much is left if everything that follows from the letter before counts only once */
function steps(text: string): number {
	let count = 0;
	for (let i = 0; i < text.length; i++) {
		const pair = text.slice(i - 1, i + 1);
		if (i === 0 || (pair[0] !== pair[1] && !RUNS.some((run) => run.includes(pair)))) count++;
	}
	return count;
}

export function passwordIssue(password: string, username = ''): PasswordIssue | null {
	// What the account goes by, see cleaned() in account/secrets.ts
	const typed = password.normalize('NFC').trim();
	if (typed.length < PASSWORD_MIN) return 'short';
	const text = plain(typed);
	const letters = [bare(text), bare([...text.replace(/[^\p{L}]+$/u, '')].map((c) => LEET[c] ?? c).join(''))].map(once);
	const name = bare(plain(username));
	// Little else than the name
	if (name.length >= 3 && letters.some((l) => l.includes(name) && l.length - name.length < 4)) return 'name';
	if (letters.some((l) => COMMON.has(l))) return 'common';
	if (new Set(text).size < 5 || steps(once(text)) < 5) return 'simple';
	return null;
}
