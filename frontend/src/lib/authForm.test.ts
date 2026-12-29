import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	authErrorMessage,
	authProblem,
	enabledModulesFrom,
	initialSelection,
	installPlatform,
	joinGerman,
	newPasswordError,
	newUsernameAutoComplete,
	normalizeRecoveryCode,
	passwordHint,
	passwordState,
	repeatHint,
	solveProofOfWork,
	usernameHint,
	usernameIssue
} from './authForm';
import { SELECTABLE_MODULES } from './moduleCatalog';

describe('usernameIssue', () => {
	it('accepts what the backend regex accepts', () => {
		expect(usernameIssue('abc')).toBeNull();
		expect(usernameIssue('  Max_Muster_93  ')).toBeNull();
		expect(usernameIssue('a'.repeat(20))).toBeNull();
	});

	it('names the first problem', () => {
		expect(usernameIssue('   ')).toBe('empty');
		expect(usernameIssue('jörg')).toBe('chars');
		expect(usernameIssue('max muster')).toBe('chars');
		expect(usernameIssue('ab')).toBe('length');
		expect(usernameIssue('a'.repeat(21))).toBe('length');
	});
});

describe('passwordState', () => {
	it('does not complain while the repeat is still a prefix', () => {
		expect(passwordState('geheim123', 'geh')).toEqual({ longEnough: true, matches: false, mismatch: false });
	});

	it('flags a real mismatch and a match', () => {
		expect(passwordState('geheim123', 'gex').mismatch).toBe(true);
		expect(passwordState('geheim123', 'geheim1234').mismatch).toBe(true);
		expect(passwordState('geheim123', 'geheim123')).toEqual({ longEnough: true, matches: true, mismatch: false });
	});

	it('checks the minimum length', () => {
		expect(passwordState('kurz', '').longEnough).toBe(false);
		expect(newPasswordError('kurz', 'kurz')).toMatch(/mindestens 8/);
		expect(newPasswordError('geheim123', 'geheim124')).toMatch(/nicht überein/);
		expect(newPasswordError('geheim123', 'geheim123')).toBeNull();
	});
});

describe('modules', () => {
	it('sends every selectable module once', () => {
		const modules = enabledModulesFrom({ weather: true, crew: true, extra: true });
		expect(modules.weather).toBe(true);
		expect(modules.crew).toBe(true);
		expect(modules.forex).toBe(false);
		expect(Object.keys(modules).sort()).toEqual([...SELECTABLE_MODULES.map((m) => m.key)].sort());
	});

	it('starts with everything, or only the invited modules', () => {
		expect(Object.values(initialSelection()).every(Boolean)).toBe(true);
		const invited = initialSelection(['weather', 'crew']);
		expect(Object.entries(invited).filter(([, on]) => on).map(([key]) => key)).toEqual(['weather', 'crew']);
	});
});

describe('normalizeRecoveryCode', () => {
	it('restores the exact format', () => {
		expect(normalizeRecoveryCode('SUPER-ABCD-EFGH-JKLM')).toBe('SUPER-ABCD-EFGH-JKLM');
		expect(normalizeRecoveryCode(' super-abcd-efgh-jklm ')).toBe('SUPER-ABCD-EFGH-JKLM');
		expect(normalizeRecoveryCode('SUPER ABCD EFGH JKLM')).toBe('SUPER-ABCD-EFGH-JKLM');
		expect(normalizeRecoveryCode('superabcdefghjklm')).toBe('SUPER-ABCD-EFGH-JKLM');
		expect(normalizeRecoveryCode('ABCD-EFGH-JKLM')).toBe('SUPER-ABCD-EFGH-JKLM');
	});

	it('leaves anything else to the server', () => {
		expect(normalizeRecoveryCode(' abc ')).toBe('ABC');
	});
});

describe('authErrorMessage', () => {
	it('explains an unreachable server instead of the browser text', () => {
		expect(authErrorMessage(new TypeError('Failed to fetch'), 'x')).toMatch(/Keine Verbindung/);
		expect(authErrorMessage(new Error('Benutzername oder Passwort falsch'), 'x')).toBe('Benutzername oder Passwort falsch');
		expect(authErrorMessage('kaputt', 'Anmeldung fehlgeschlagen')).toBe('Anmeldung fehlgeschlagen');
	});
});

describe('joinGerman', () => {
	it('joins like a sentence', () => {
		expect(joinGerman([])).toBe('');
		expect(joinGerman(['Wetter'])).toBe('Wetter');
		expect(joinGerman(['Wetter', 'Einkaufsliste'])).toBe('Wetter und Einkaufsliste');
		expect(joinGerman(['Wetter', 'Einkaufsliste', 'Crew'])).toBe('Wetter, Einkaufsliste und Crew');
	});
});

describe('installPlatform', () => {
	it('recognises iPhone, iPad as Mac with touch, Android and desktop', () => {
		expect(installPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('ios');
		expect(installPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ios');
		expect(installPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe('desktop');
		expect(installPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('android');
		expect(installPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('desktop');
	});
});

describe('newUsernameAutoComplete', () => {
	const mac = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 };
	const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 };

	it('keeps address suggestions away in Brave, they crash it', () => {
		expect(newUsernameAutoComplete({ ...mac, brave: {} } as typeof mac)).toBe('off');
	});

	it('names the field everywhere else, also in Brave on the iPhone', () => {
		expect(newUsernameAutoComplete(mac)).toBe('username');
		expect(newUsernameAutoComplete(iphone)).toBe('username');
		expect(newUsernameAutoComplete({ ...iphone, brave: {} } as typeof iphone)).toBe('username');
	});
});

describe('solveProofOfWork', () => {
	it('finds the first nonce the backend accepts', async () => {
		const challenge = 'abc123';
		const nonce = await solveProofOfWork(challenge, 2, 64);
		const hash = (n: number) => createHash('sha256').update(`${challenge}:${n}`).digest('hex');
		expect(hash(nonce).startsWith('00')).toBe(true);
		for (let n = 0; n < nonce; n++) expect(hash(n).startsWith('00')).toBe(false);
	});
});

describe('hints below the fields', () => {
	it('does not complain about a half typed name', () => {
		expect(usernameHint('', false).tone).toBe('muted');
		expect(usernameHint('ab', false).tone).toBe('muted');
		expect(usernameHint('abc', false).tone).toBe('ok');
	});

	it('names a forbidden character at once, the rest only when asked', () => {
		expect(usernameHint('jü', false)).toEqual({ text: 'Nur Buchstaben ohne Umlaute, Ziffern und Unterstrich.', tone: 'error' });
		expect(usernameHint('ab', true)).toEqual({ text: '3 bis 20 Zeichen.', tone: 'error' });
		expect(usernameHint('', true)).toEqual({ text: 'Wähle einen Benutzernamen.', tone: 'error' });
	});

	it('follows the length of the password', () => {
		expect(passwordHint('kurz', false).tone).toBe('muted');
		expect(passwordHint('kurz', true).tone).toBe('error');
		expect(passwordHint('lang-genug', false).tone).toBe('ok');
	});

	it('stays silent while the repeated password may still match', () => {
		expect(repeatHint('lang-genug', '', false)).toBeUndefined();
		expect(repeatHint('lang-genug', 'lang', false)).toBeUndefined();
		expect(repeatHint('lang-genug', 'lanx', false)).toEqual({ text: 'Stimmt nicht überein', tone: 'error' });
		expect(repeatHint('lang-genug', 'lang-genug', false)).toEqual({ text: 'Stimmt überein', tone: 'ok' });
	});

	it('asks for the missing repetition once the form was sent', () => {
		expect(repeatHint('lang-genug', '', true)).toEqual({ text: 'Bitte noch einmal eingeben', tone: 'error' });
		expect(repeatHint('lang-genug', 'lang', true)).toEqual({ text: 'Stimmt nicht überein', tone: 'error' });
	});
});

describe('authProblem', () => {
	it('is null when the request went through', async () => {
		expect(await authProblem(async () => {}, 'x')).toBeNull();
	});

	it('explains a failure in German', async () => {
		expect(await authProblem(() => Promise.reject(new Error('Benutzername ist bereits vergeben')), 'x')).toBe('Benutzername ist bereits vergeben');
		expect(await authProblem(() => Promise.reject(new TypeError('Failed to fetch')), 'x')).toMatch(/^Keine Verbindung/);
		expect(await authProblem(() => Promise.reject('?'), 'Anmeldung fehlgeschlagen')).toBe('Anmeldung fehlgeschlagen');
	});
});
