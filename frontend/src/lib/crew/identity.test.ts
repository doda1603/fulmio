// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { WrongCode } from '../account/accountKeys';
import { accountKeyFrom, newAccountKey } from '../account/secrets';
import { b64, unB64 } from '../crypto/keySlots';
import { oldStored } from './__tests__/oldStored';
import { createIdentity, openStored, openWithCrewCode, safetyNumber, storedFrom, type OwnIdentity, type PublicIdentity } from './identity';

const shared = async (own: OwnIdentity, other: PublicIdentity) => {
	const point = await crypto.subtle.importKey('raw', unB64(other.public), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: point }, own.private, 256)));
};

describe('Schlüssel eines Kontos', () => {
	it('öffnen sich mit dem Kontoschlüssel, beide Geräte rechnen dasselbe', async () => {
		const key = await newAccountKey();
		const [own, ben] = [await createIdentity('anna', 1, key), await createIdentity('ben', 1, await newAccountKey())];
		const stored = await storedFrom([own], key);
		const [phone] = await openStored(stored, key);
		expect(phone).toMatchObject({ user: 'anna', version: 1, public: own.public });
		const secret = await shared(phone, ben);
		expect(secret).toBe(await shared(own, ben));
		expect(secret).toBe(await shared(ben, stored));
	});

	it('nehmen die früheren mit, auch die unter einem anderen Kontoschlüssel', async () => {
		const [before, now] = [await newAccountKey(), await newAccountKey()];
		const [first, second] = [await createIdentity('anna', 1, before), await createIdentity('anna', 2, now)];
		const opened = await openStored(await storedFrom([second, first], now), now);
		expect(opened.map(({ version, public: point }) => [version, point])).toEqual([[2, second.public], [1, first.public]]);
		// That device can hand them on in turn
		const third = await createIdentity('anna', 3, now);
		expect((await openStored(await storedFrom([third, ...opened], now), now)).map((o) => o.version)).toEqual([3, 2, 1]);
	});

	it('geben dem Server nichts, womit er sie öffnen könnte', async () => {
		const key = await newAccountKey();
		const own = await createIdentity('anna', 1, key);
		const stored = await storedFrom([own], key);
		expect(JSON.stringify(stored)).not.toContain(b64(key.raw));
		expect(Object.keys(stored).sort()).toEqual(['key_id', 'public', 'secret', 'user', 'version']);
		expect(unB64(stored.public)).toHaveLength(65);
		await expect(crypto.subtle.exportKey('jwk', own.private)).rejects.toThrow();
		await expect(openStored(stored, await newAccountKey())).rejects.toThrow();
	});

	it('merken, wenn der Server etwas vertauscht', async () => {
		const key = await newAccountKey();
		const stored = await storedFrom([await createIdentity('anna', 2, key)], key);
		const other = await storedFrom([await createIdentity('ben', 2, key)], key);
		for (const changed of [{ ...stored, public: other.public }, { ...stored, version: 3 }, { ...stored, user: 'ben' }, { ...stored, secret: other.secret }, { ...stored, key_id: '' }]) await expect(openStored(changed, key)).rejects.toThrow();
	});

	it('von vor dem Kontoschlüssel öffnen sich mit dem Code von damals', async () => {
		const { stored, code, root, own } = await oldStored('anna');
		await expect(openWithCrewCode(stored, '0000000000000000')).rejects.toBeInstanceOf(WrongCode);
		await expect(openWithCrewCode(null, code)).rejects.toBeInstanceOf(WrongCode);
		const key = await accountKeyFrom(await openWithCrewCode(stored, code));
		expect(key.raw).toEqual(root);
		expect((await openStored(stored, key))[0].public).toBe(own.public);
	});
});

describe('Sicherheitsnummer', () => {
	it('ist auf beiden Seiten gleich und ändert sich mit jedem Schlüssel', async () => {
		const [anna, ben, stranger] = await Promise.all(['anna', 'ben', 'ben'].map(async (user) => createIdentity(user, 1, await newAccountKey())));
		const number = await safetyNumber(anna, ben);
		expect(number).toHaveLength(12);
		for (const group of number) expect(group).toMatch(/^\d{5}$/);
		expect(await safetyNumber(ben, anna)).toEqual(number);
		const underslid = await safetyNumber(anna, stranger);
		expect(underslid).not.toEqual(number);
		// The half of Anna is the same: it tells whose keys have changed
		expect(underslid.slice(0, 6)).toEqual(number.slice(0, 6));
	});

	it('bleibt über Versionen der App hinweg dieselbe', async () => {
		const point = (x: string) => b64(Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 4 : (i * 7 + x.charCodeAt(0)) % 256)));
		expect(await safetyNumber({ user: 'b', version: 1, public: point('b') }, { user: 'a', version: 9, public: point('a') })).toMatchInlineSnapshot(`
			[
			  "96345",
			  "14010",
			  "71569",
			  "61123",
			  "08059",
			  "21254",
			  "06129",
			  "07982",
			  "46345",
			  "21551",
			  "42018",
			  "26149",
			]
		`);
	});
});
