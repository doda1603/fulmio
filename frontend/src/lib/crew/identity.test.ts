// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { b64, unB64 } from '../crypto/keySlots';
import { createIdentity, newDevicePass, newRecovery, openIdentity, readKeyCode, safetyNumber, WrongCode, type OwnIdentity, type PublicIdentity } from './identity';

const ITER = 1000; // fast in the test
const shared = async (own: OwnIdentity, other: PublicIdentity) => {
	const point = await crypto.subtle.importKey('raw', unB64(other.public), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: point }, own.private, 256)));
};

describe('Schlüssel eines Kontos', () => {
	it('öffnet sich mit dem Wiederherstellungscode, beide Geräte rechnen dasselbe', async () => {
		const { code, own, stored } = await createIdentity('anna', 1, ITER);
		const ben = await createIdentity('ben', 1, ITER);
		expect(code).toMatch(/^CREW(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
		const phone = await openIdentity(stored, stored.recovery, readKeyCode(code.toLowerCase().replace(/-/g, ' '))!);
		expect(phone).toMatchObject({ user: 'anna', version: 1, public: own.public });
		const secret = await shared(phone, ben.own);
		expect(secret).toBe(await shared(own, ben.own));
		expect(secret).toBe(await shared(ben.own, stored));
	});

	it('gibt dem Server nichts, womit er sie öffnen könnte', async () => {
		const { code, own, stored } = await createIdentity('anna', 1, ITER);
		const sent = JSON.stringify(stored);
		for (const secret of [code, code.slice(5), code.replace(/-/g, '').slice(4), b64(own.root)]) expect(sent).not.toContain(secret);
		expect(Object.keys(stored).sort()).toEqual(['public', 'recovery', 'secret', 'user', 'version']);
		expect(unB64(stored.public)).toHaveLength(65);
		await expect(crypto.subtle.exportKey('jwk', own.private)).rejects.toThrow();
	});

	it('lässt mit einem Gerätecode ein weiteres Gerät herein', async () => {
		const { own, stored } = await createIdentity('anna', 1, ITER);
		const { code, slot } = await newDevicePass(own, ITER);
		expect(code).toMatch(/^.{4}-.{4}-.{4}$/);
		const second = await openIdentity(stored, slot, readKeyCode(code)!);
		expect(second.public).toBe(own.public);
		// That one can let in the next
		const next = await newDevicePass(second, ITER);
		expect((await openIdentity(stored, next.slot, readKeyCode(next.code)!)).public).toBe(own.public);
	});

	it('sagt, dass ein Code nicht passt, auch der alte nach einem neuen', async () => {
		const { code, own, stored } = await createIdentity('anna', 1, ITER);
		const { code: later, slot } = await newRecovery(own, ITER);
		expect((await openIdentity({ ...stored, recovery: slot }, slot, readKeyCode(later)!)).public).toBe(own.public);
		await expect(openIdentity(stored, slot, readKeyCode(code)!)).rejects.toBeInstanceOf(WrongCode);
	});

	it('merkt, wenn der Server etwas vertauscht', async () => {
		const { code, stored } = await createIdentity('anna', 2, ITER);
		const other = await createIdentity('ben', 2, ITER);
		const right = readKeyCode(code)!;
		for (const changed of [{ ...stored, public: other.stored.public }, { ...stored, version: 3 }, { ...stored, user: 'ben' }, { ...stored, secret: other.stored.secret }]) {
			const error = await openIdentity(changed, stored.recovery, right).then(() => null, (e: unknown) => e);
			expect(error).toBeInstanceOf(Error);
			// The code was right: it must not look like a typing error
			expect(error).not.toBeInstanceOf(WrongCode);
		}
	});

	it('erkennt an der Länge, welcher Code es ist', () => {
		expect(readKeyCode('crew-0123-4567-89ab-cdef')).toEqual({ type: 'recovery', code: '0123456789ABCDEF' });
		expect(readKeyCode(' 0123 4567 89ab cdef ')?.type).toBe('recovery');
		expect(readKeyCode('ol1i-4567-89ab')).toEqual({ type: 'device', code: '0111456789AB' });
		// The code of the account and that of the finance plan are something else
		for (const wrong of ['', 'SUPER-ABCD-EFGH-JKMN', 'PLAN-0123-4567-89AB-CDEF', '0123-4567', 'crew']) expect(readKeyCode(wrong)).toBeNull();
	});
});

describe('Sicherheitsnummer', () => {
	it('ist auf beiden Seiten gleich und ändert sich mit jedem Schlüssel', async () => {
		const [anna, ben, stranger] = await Promise.all([createIdentity('anna', 1, ITER), createIdentity('ben', 1, ITER), createIdentity('ben', 1, ITER)]);
		const number = await safetyNumber(anna.own, ben.stored);
		expect(number).toHaveLength(12);
		for (const group of number) expect(group).toMatch(/^\d{5}$/);
		expect(await safetyNumber(ben.own, anna.stored)).toEqual(number);
		const underslid = await safetyNumber(anna.own, stranger.stored);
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
