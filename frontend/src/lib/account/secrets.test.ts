// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { b64, unB64 } from '../crypto/keySlots';
import { accountKeyFrom, fromCode, fromPassword, keyProof, newAccountKey, newRecoveryCode, newSignIn, oldProof, readRecoveryCode, unwrapKey, Untrustworthy, wrapKey } from './secrets';

const ITER = 1000; // fast in the test
const SALT = 'AAECAwQFBgcICQoLDA0ODw==';

describe('Passwort', () => {
	it('rechnet dasselbe wie der Server für ältere Apps', async () => {
		// backend/internal/models/account_key_test.go has these values too
		expect((await fromPassword('Größe zählt 42', SALT)).proof).toBe('ZLoA9sHoBL+dBrnij3ln8wUGtHTUul/cSd9Bq2FIxfA=');
		expect((await fromPassword('correct horse', SALT)).proof).toBe('OZsSe2xvb1FpDSIkPHOU6tLwRWQtMiUtLEFcyfGwjWA=');
	});

	it('stört sich nicht an Tastaturen, die Buchstaben anders schreiben oder ein Leerzeichen anhängen', async () => {
		const proof = async (typed: string) => (await fromPassword(typed, SALT, ITER)).proof;
		expect(await proof('Gro\u0308ße zählt ')).toBe(await proof('Größe zählt'));
		expect(await proof('größe zählt')).not.toBe(await proof('Größe zählt'));
	});

	it('gibt dem Server nichts, was den Kontoschlüssel öffnet', async () => {
		const { signIn, kek } = await newSignIn('correct horse', ITER);
		const key = await newAccountKey();
		const slot = await wrapKey(key, kek, 'password');
		await expect(crypto.subtle.exportKey('raw', kek)).rejects.toThrow();
		const fromProof = await crypto.subtle.importKey('raw', unB64(signIn.proof), 'AES-GCM', false, ['encrypt', 'decrypt']);
		expect(await unwrapKey(slot, key.id, fromProof, 'password')).toBeNull();
		expect(await unwrapKey(slot, key.id, kek, 'password')).toEqual(key);
		// Every password gets a salt of its own
		expect((await newSignIn('correct horse', ITER)).signIn.salt).not.toBe(signIn.salt);
	});

	it('nimmt vom Server kein Salz, das keins ist', async () => {
		for (const salt of ['', 'AAAA', '???', b64(new Uint8Array(64))]) await expect(fromPassword('x', salt, ITER)).rejects.toBeInstanceOf(Untrustworthy);
	});

	it('zeigt alten Konten ihren eigenen Hash, ohne das Passwort zu schicken', async () => {
		// Made by Go with bcrypt.DefaultCost, for "correct horse"
		const hash = await oldProof('correct horse', '$2a$10$abcdefghijklmnopqrstuu');
		expect(hash).toMatch(/^\$2a\$10\$abcdefghijklmnopqrstuu.{31}$/);
		expect(await oldProof('correct horse', hash.slice(0, 29))).toBe(hash);
		expect(await oldProof('falsch', hash.slice(0, 29))).not.toBe(hash);
	});

	it('lässt sich für alte Konten nicht auf wenige Runden herunterhandeln', async () => {
		for (const salt of ['', '$2a$04$abcdefghijklmnopqrstuu', '$2a$31$abcdefghijklmnopqrstuu', '$1$abcdefghijklmnopqrstuu', '$2a$10$kurz']) await expect(oldProof('x', salt)).rejects.toBeInstanceOf(Untrustworthy);
	});
});

describe('Recovery-Code', () => {
	it('ist lesbar, wie auch immer ihn jemand abtippt', async () => {
		const code = newRecoveryCode();
		expect(code).toMatch(/^FULMIO(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
		const { proof } = await fromCode(code, ITER);
		for (const typed of [code.toLowerCase(), code.replace(/-/g, ' '), code.slice(7), ` ${code.replace(/0/g, 'o').replace(/1/g, 'l')} `]) expect((await fromCode(typed, ITER)).proof).toBe(proof);
		expect((await fromCode(newRecoveryCode(), ITER)).proof).not.toBe(proof);
	});

	it('unterscheidet die Codes von früher und lehnt alles andere ab', () => {
		expect(readRecoveryCode('super abcd efgh jklm')).toEqual({ kind: 'old', code: 'SUPER-ABCD-EFGH-JKLM' });
		expect(readRecoveryCode('ABCD-EFGH-JKLM')).toEqual({ kind: 'old', code: 'SUPER-ABCD-EFGH-JKLM' });
		expect(readRecoveryCode('CREW-0123-4567-89AB-CDEF')).toEqual({ kind: 'crew', code: '0123456789ABCDEF' });
		expect(readRecoveryCode('FULMIO-0123-4567-89ab-cdef')).toEqual({ kind: 'code', code: '0123456789ABCDEF' });
		for (const wrong of ['', 'FULMIO', 'PLAN-0123-4567-89AB-CDEF', '0123-4567', 'FULMIO-0123-4567-89AB-CDE']) expect(readRecoveryCode(wrong)).toBeNull();
	});
});

describe('Kontoschlüssel', () => {
	it('öffnet sich nur auf dem Weg, für den er eingepackt wurde', async () => {
		const [key, other, { kek }] = [await newAccountKey(), await newAccountKey(), await newSignIn('correct horse', ITER)];
		const slot = await wrapKey(key, kek, 'password');
		expect(await unwrapKey(slot, key.id, kek, 'recovery')).toBeNull();
		expect(await unwrapKey(slot, other.id, kek, 'password')).toBeNull();
		expect(await unwrapKey({ ...slot, iv: '???' }, key.id, kek, 'password')).toBeNull();
		expect(await unwrapKey(slot, key.id, (await newSignIn('correct horse', ITER)).kek, 'password')).toBeNull();
	});

	it('zeigt sich dem Server, ohne sich zu verraten', async () => {
		const key = await newAccountKey();
		const shown = [key.id, await keyProof(key), b64(key.raw)];
		expect(new Set(shown).size).toBe(3);
		expect(await accountKeyFrom(key.raw)).toEqual(key);
		expect(await keyProof(await accountKeyFrom(key.raw))).toBe(shown[1]);
	});
});
