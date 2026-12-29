// @vitest-environment node
// Node instead of jsdom: real blob streams, CompressionStream and WebCrypto as in the browser
import { describe, expect, it } from 'vitest';
import {
	applyPendingSlots,
	b64,
	decrypt,
	deriveKey,
	eigeneSpeicherung,
	encrypt,
	encryptV2,
	importDataKey,
	KDF_ITER,
	MAX_KEYS,
	newDataKey,
	newFinanceCode,
	newSalt,
	normalizeFinanceCode,
	openSlot,
	tryKey,
	umschlagId,
	unB64,
	unwrapSlot,
	wrapSlot,
	type Envelope,
	type EnvelopeV2,
	type KeySlot,
	type PendingSlot,
} from './envelope';
import { mergePlan } from './merge';
import { newData } from './model';

const ITER = 1000; // fast in the test; the app uses KDF_ITER

describe('envelope', () => {
	it('encrypts packed and reads it back with the same passphrase', async () => {
		const salt = newSalt();
		const key = await deriveKey('finanzplan', salt, ITER);
		const plan = { app: 'Finanzplan', szenarien: [{ name: 'Basis', posten: Array.from({ length: 50 }, (_, i) => ({ name: `Posten ${i}`, betrag: i * 10 })) }] };
		const text = await encrypt(plan, key, salt, ITER);
		const env = JSON.parse(text) as Envelope;
		expect(env).toMatchObject({ v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt, z: 'gzip' });
		expect(text).not.toContain('Posten');
		expect(await decrypt(env, await deriveKey('finanzplan', salt, ITER))).toEqual(plan);
	});

	it('says the passphrase is wrong instead of failing obscurely', async () => {
		const salt = newSalt();
		const env = JSON.parse(await encrypt({ a: 1 }, await deriveKey('richtig', salt, ITER), salt, ITER)) as Envelope;
		await expect(tryKey(env, await deriveKey('falsch', salt, ITER))).rejects.toThrow('Das Passwort passt nicht.');
	});

	it('reads envelopes written without compression', async () => {
		const salt = newSalt();
		const key = await deriveKey('x', salt, ITER);
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('{"ok":true}')));
		expect(await decrypt({ v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt, iv: b64(iv), ct: b64(ct) }, key)).toEqual({ ok: true });
	});

	it('keeps bytes intact across base64, also beyond one chunk', () => {
		const bytes = Uint8Array.from({ length: 0x8000 * 2 + 17 }, (_, i) => (i * 7919) % 256);
		expect(unB64(b64(bytes))).toEqual(bytes);
	});

	it('uses the iteration count the server requires', () => {
		// ValidateFinanceEnvelope in the backend requires at least 100,000 rounds
		expect(KDF_ITER).toBeGreaterThanOrEqual(100000);
	});
});

describe('envelope v2: Datenschlüssel mit Zugängen', () => {
	const plan = { app: 'Finanzplan', szenarien: [{ name: 'Basis' }] };

	async function v2(pass: string, code?: string) {
		const { raw, key } = await newDataKey();
		const salt = newSalt();
		const keys = [await wrapSlot(raw, await deriveKey(pass, salt, ITER), 'password', salt, ITER)];
		if (code) {
			const cs = newSalt();
			keys.push(await wrapSlot(raw, await deriveKey(normalizeFinanceCode(code)!, cs, ITER), 'recovery', cs, ITER));
		}
		return { raw, key, keys, env: JSON.parse(await encryptV2(plan, key, keys)) as EnvelopeV2 };
	}

	it('öffnet mit Passwort und mit Wiederherstellungscode', async () => {
		const code = newFinanceCode();
		const { env } = await v2('geheim', code);
		expect(env).toMatchObject({ v: 2, kdf: 'PBKDF2-SHA256', z: 'gzip' });
		expect(env.keys.map((k) => k.type)).toEqual(['password', 'recovery']);
		const p = await openSlot(env, 'geheim', 'password');
		expect(await decrypt(env, await importDataKey(p.raw))).toEqual(plan);
		// Code typed in lower case, without prefix and with spaces
		const c = await openSlot(env, code.slice(5).toLowerCase().replace(/-/g, ' '), 'recovery');
		expect(await decrypt(env, await importDataKey(c.raw))).toEqual(plan);
	});

	it('sagt, wenn Passwort oder Code nicht passen', async () => {
		const { env } = await v2('geheim', newFinanceCode());
		await expect(openSlot(env, 'falsch', 'password')).rejects.toThrow('Das Passwort passt nicht.');
		await expect(openSlot(env, newFinanceCode(), 'recovery')).rejects.toThrow('Der Wiederherstellungscode passt nicht.');
		await expect(openSlot(env, 'kein code', 'recovery')).rejects.toThrow('Der Wiederherstellungscode passt nicht.');
		const ohneCode = await v2('geheim');
		await expect(openSlot(ohneCode.env, newFinanceCode(), 'recovery')).rejects.toThrow('Der Wiederherstellungscode passt nicht.');
	});

	it('ein neues Passwort packt nur den Datenschlüssel neu ein, frühere Stände bleiben lesbar', async () => {
		const { raw, key, keys, env: frueher } = await v2('alt', newFinanceCode());
		const salt = newSalt();
		const neu = [await wrapSlot(raw, await deriveKey('neu', salt, ITER), 'password', salt, ITER), ...keys.filter((k) => k.type !== 'password')];
		const jetzt = JSON.parse(await encryptV2({ ...plan, x: 1 }, key, neu)) as EnvelopeV2;
		const offen = await openSlot(jetzt, 'neu', 'password');
		await expect(openSlot(jetzt, 'alt', 'password')).rejects.toThrow('Das Passwort passt nicht.');
		// The earlier state opens with the data key that the new password yields
		expect(await decrypt(frueher, await importDataKey(offen.raw))).toEqual(plan);
	});

	it('ein Gerät mit dem Schlüssel eines v1-Plans öffnet ihn nach der Umstellung', async () => {
		const salt = newSalt();
		const gemerkt = await deriveKey('geheim', salt, ITER); // this is how it is stored in IndexedDB
		const alt = JSON.parse(await encrypt(plan, gemerkt, salt, ITER)) as Envelope;
		expect(await decrypt(alt, gemerkt)).toEqual(plan);
		// Switch to v2 with the same key as key slot, without knowing the password
		const { raw, key } = await newDataKey();
		const env = JSON.parse(await encryptV2(plan, key, [await wrapSlot(raw, gemerkt, 'password', salt, ITER)])) as EnvelopeV2;
		const dk = await importDataKey(await unwrapSlot(env.keys[0], gemerkt));
		expect(await decrypt(env, dk)).toEqual(plan);
		expect((await openSlot(env, 'geheim', 'password')).slot.salt).toBe(salt);
	});

	it('Wiederherstellungscodes: Form, Zufall und tolerantes Lesen', () => {
		const code = newFinanceCode();
		expect(code).toMatch(/^PLAN-[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
		expect(new Set(Array.from({ length: 50 }, newFinanceCode)).size).toBe(50);
		expect(normalizeFinanceCode(code)).toBe(code.slice(5).replace(/-/g, ''));
		expect(normalizeFinanceCode('plan-0O1I-L000-abcd-efgh')).toBe('0011100' + '0ABCDEFGH');
		expect(normalizeFinanceCode('PLAN-1234')).toBeNull();
		expect(normalizeFinanceCode('')).toBeNull();
	});
});

describe('unwrapSlot', () => {
	it('nimmt nur echte Datenschlüssel: Ein leerer Plan aus v1 hat 24 Bytes und dem Server bekannten Inhalt', async () => {
		const kek = await importDataKey(crypto.getRandomValues(new Uint8Array(32)));
		for (const [size, fits] of [[32, true], [24, false], [16, false], [33, false]] as const) {
			const slot = await wrapSlot(new Uint8Array(size), kek, 'password', 'c2Fseg==', KDF_ITER);
			if (fits) expect(await unwrapSlot(slot, kek)).toHaveLength(32);
			else await expect(unwrapSlot(slot, kek)).rejects.toMatchObject({ name: 'OperationError' });
		}
	});
});

describe('applyPendingSlots: hier geänderte Zugänge überstehen einen Konflikt', () => {
	const plan = { app: 'Finanzplan' };
	async function zugang(geheim: string) {
		const salt = newSalt();
		return { salt, iter: ITER, kek: await deriveKey(geheim, salt, ITER) } satisfies PendingSlot;
	}

	it('behält das eigene neue Passwort und den Code vom Server', async () => {
		const { raw, key } = await newDataKey();
		const altPw = await zugang('alt'),
			code = newFinanceCode(),
			codeZ = await zugang(normalizeFinanceCode(code)!);
		const vomServer: KeySlot[] = [await wrapSlot(raw, altPw.kek, 'password', altPw.salt, ITER), await wrapSlot(raw, codeZ.kek, 'recovery', codeZ.salt, ITER)];
		const neuPw = await zugang('neu');
		const keys = await applyPendingSlots(vomServer, raw, new Map([['password', neuPw]]));
		expect(keys.map((k) => k.type)).toEqual(['password', 'recovery']);
		expect(keys[0].salt).toBe(neuPw.salt);
		expect(keys[1]).toEqual(vomServer[1]);
		const env = JSON.parse(await encryptV2(plan, key, keys)) as EnvelopeV2;
		expect(await decrypt(env, await importDataKey((await openSlot(env, 'neu', 'password')).raw))).toEqual(plan);
		expect(await decrypt(env, await importDataKey((await openSlot(env, code, 'recovery')).raw))).toEqual(plan);
		await expect(openSlot(env, 'alt', 'password')).rejects.toThrow('Das Passwort passt nicht.');
	});

	it('behält einen Code, den ein anderes Gerät gleichzeitig angelegt hat', async () => {
		const { raw, key } = await newDataKey();
		const pw = await zugang('pw'),
			alterCode = await zugang('ALT'),
			codeDort = newFinanceCode(),
			codeDortZ = await zugang(normalizeFinanceCode(codeDort)!),
			codeHier = newFinanceCode(),
			codeHierZ = { ...(await zugang(normalizeFinanceCode(codeHier)!)), ersetzt: [alterCode.salt] };
		// The other device has already replaced the old code with a new one and saved, here it was replaced at the same time
		const vomServer: KeySlot[] = [await wrapSlot(raw, pw.kek, 'password', pw.salt, ITER), await wrapSlot(raw, codeDortZ.kek, 'recovery', codeDortZ.salt, ITER)];
		const keys = await applyPendingSlots(vomServer, raw, new Map([['recovery', codeHierZ]]));
		expect(keys.map((k) => k.salt)).toEqual([pw.salt, codeDortZ.salt, codeHierZ.salt]);
		const env = JSON.parse(await encryptV2(plan, key, keys)) as EnvelopeV2;
		expect(await decrypt(env, await importDataKey((await openSlot(env, codeDort, 'recovery')).raw))).toEqual(plan);
		expect(await decrypt(env, await importDataKey((await openSlot(env, codeHier, 'recovery')).raw))).toEqual(plan);
		// The replaced old code is dropped
		const mitAltem = await applyPendingSlots([...vomServer, await wrapSlot(raw, alterCode.kek, 'recovery', alterCode.salt, ITER)], raw, new Map([['recovery', codeHierZ]]));
		expect(mitAltem.map((k) => k.salt)).not.toContain(alterCode.salt);
	});

	it('bleibt bei höchstens vier Zugängen, die eigenen bleiben', async () => {
		const { raw } = await newDataKey();
		const pw = await zugang('pw');
		const fremde = await Promise.all(['a', 'b', 'c'].map((x) => zugang(x)));
		const hier = { ...(await zugang('hier')), ersetzt: [] };
		const vomServer: KeySlot[] = [await wrapSlot(raw, pw.kek, 'password', pw.salt, ITER), ...(await Promise.all(fremde.map((z) => wrapSlot(raw, z.kek, 'recovery', z.salt, ITER))))];
		const keys = await applyPendingSlots(vomServer, raw, new Map([['recovery', hier]]));
		expect(keys).toHaveLength(MAX_KEYS);
		expect(keys[0].salt).toBe(pw.salt);
		expect(keys.map((k) => k.salt)).toContain(hier.salt);
	});

	it('packt einen neuen Code um einen anderen Datenschlüssel neu ein', async () => {
		// Created here with data key A, the server sends data key B (both devices switched over at the same time)
		const a = await newDataKey(),
			b = await newDataKey();
		const pw = await zugang('geheim');
		const code = newFinanceCode(),
			codeZ = await zugang(normalizeFinanceCode(code)!);
		const vomServer = [await wrapSlot(b.raw, pw.kek, 'password', pw.salt, ITER)];
		const keys = await applyPendingSlots(vomServer, b.raw, new Map([['recovery', codeZ]]));
		const env = JSON.parse(await encryptV2(plan, b.key, keys)) as EnvelopeV2;
		expect(await decrypt(env, await importDataKey((await openSlot(env, code, 'recovery')).raw))).toEqual(plan);
		expect(a.raw).not.toEqual(b.raw);
	});

	it('übernimmt ohne offene Zugänge einfach die vom Server', async () => {
		const { raw } = await newDataKey();
		const pw = await zugang('x');
		const vomServer = [await wrapSlot(raw, pw.kek, 'password', pw.salt, ITER)];
		expect(await applyPendingSlots(vomServer, raw, new Map())).toEqual(vomServer);
	});
});

describe('Verbindung bricht nach dem Speichern ab', () => {
	it('erkennt die eigene Speicherung auf dem Server an ihrem iv', async () => {
		const { raw, key } = await newDataKey();
		const slot = await wrapSlot(raw, await deriveKey('geheim', newSalt(), ITER), 'password', newSalt(), ITER);
		const a = await encryptV2({ x: 1 }, key, [slot]),
			b = await encryptV2({ x: 1 }, key, [slot]);
		expect(umschlagId(a)).toBeTruthy();
		expect(umschlagId(a)).not.toBe(umschlagId(b)); // even with the same content
		expect(eigeneSpeicherung(a, [umschlagId(b), umschlagId(a)])).toBe(true);
		expect(eigeneSpeicherung(a, [umschlagId(b)])).toBe(false);
		for (const kaputt of [null, undefined, '', 'kein JSON', '{}', 'null']) {
			expect(umschlagId(kaputt)).toBe('');
			expect(eigeneSpeicherung(kaputt, [''])).toBe(false);
		}
		expect(eigeneSpeicherung(a, undefined)).toBe(false);
	});

	it('eine danach zurückgenommene Änderung kommt nicht wieder', () => {
		const vorher = newData({ startkapital: 1000, startmonat: '2027-01' });
		const gesendet = structuredClone(vorher);
		gesendet.szenarien[0].grund.startkapital = 5000; // saved, but the response never arrived
		const hier = structuredClone(vorher); // taken back
		const kapital = (base: unknown) => mergePlan(base, hier, gesendet);
		// Against the old common state it looks as if someone else had made changes
		expect(kapital(vorher).data!.szenarien[0].grund.startkapital).toBe(5000);
		// With one's own state from the server as base (eigeneSpeicherung), what is here applies, with no notice about others
		expect(kapital(gesendet)).toMatchObject({ fremd: false, konflikte: [] });
		expect(kapital(gesendet).data!.szenarien[0].grund.startkapital).toBe(1000);
	});
});
