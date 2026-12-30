// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { b64 } from '../crypto/keySlots';
import { world } from './__tests__/world';
import { Moved, OldCode, WrongCode } from './accountKeys';
import { newSignIn } from './secrets';

const PASSWORD = 'drei nasse Hunde';
const NEXT = 'vier trockene Katzen';

let w: ReturnType<typeof world>;
beforeEach(() => void (w = world()));

/** An admin sets a password, no device with the key takes part. */
const adminSets = async (user: string, password: string) => {
	const account = w.accounts.get(user)!;
	account.login = (await newSignIn(password, 1000)).signIn;
	account.key!.password = null;
};

describe('Ein neues Konto', () => {
	it('braucht auf jedem weiteren Gerät nur das Passwort', async () => {
		const { device: phone } = await w.register('anna', PASSWORD);
		expect([phone.key(), phone.coded()]).toEqual([w.accounts.get('anna')!.key!.id, true]);
		for (let i = 0; i < 3; i++) {
			const other = w.device('anna');
			expect(await other.signIn(PASSWORD)).toBe(true);
			expect([other.key(), other.coded()]).toEqual([phone.key(), true]);
		}
		await expect(w.device('anna').signIn('falsch geraten')).rejects.toThrow('password_wrong');
	});

	it('kommt mit dem Code zurück, wenn das Passwort vergessen ist, samt Schlüssel', async () => {
		const { device: phone, code } = await w.register('anna', PASSWORD);
		const next = await w.device('anna').keys.recover('anna', code.toLowerCase(), NEXT);
		const fresh = w.device('anna');
		expect(await fresh.signIn(NEXT)).toBe(true);
		expect(fresh.key()).toBe(phone.key());
		// The next code counts, the old one does not
		await expect(fresh.keys.recover('anna', code, PASSWORD)).rejects.toThrow('recovery_wrong');
		await fresh.keys.recover('anna', next, PASSWORD);
		expect(await w.device('anna').signIn(PASSWORD)).toBe(true);
	});

	it('behält beim Wechsel des Passworts seinen Schlüssel und den Code', async () => {
		const { device: phone, code } = await w.register('anna', PASSWORD);
		await expect(phone.keys.changePassword(phone.who, 'falsch geraten', NEXT)).rejects.toThrow('password_wrong');
		expect(await phone.keys.changePassword(phone.who, PASSWORD, NEXT)).toBe('neu');
		const other = w.device('anna');
		expect([await other.signIn(NEXT), other.key(), other.coded()]).toEqual([true, phone.key(), true]);
		await expect(w.device('anna').signIn(PASSWORD)).rejects.toThrow('password_wrong');
		await w.device('anna').keys.recover('anna', code, PASSWORD);
	});
});

describe('Wenn jemand das Passwort ohne Schlüssel neu setzt', () => {
	it('richtet ein Gerät, das ihn noch hat, alles wieder ein, ohne dass jemand etwas merkt', async () => {
		const { device: phone } = await w.register('anna', PASSWORD);
		await adminSets('anna', NEXT);
		const fresh = w.device('anna');
		expect(await fresh.signIn(NEXT)).toBe(false);
		expect(await phone.signIn(NEXT)).toBe(true);
		expect(await fresh.keys.open(fresh.who, NEXT)).toBe(true);
		expect(fresh.key()).toBe(phone.key());
	});

	it('hilft der Code, danach reicht wieder das Passwort', async () => {
		const { device: phone, code } = await w.register('anna', PASSWORD);
		await adminSets('anna', NEXT);
		const fresh = w.device('anna');
		await fresh.signIn(NEXT);
		await expect(fresh.keys.openWithCode(fresh.who, NEXT, 'FULMIO-0000-0000-0000-0000')).rejects.toBeInstanceOf(WrongCode);
		await expect(fresh.keys.openWithCode(fresh.who, NEXT, 'was auch immer jemand tippt')).rejects.toBeInstanceOf(WrongCode);
		await expect(fresh.keys.openWithCode(fresh.who, NEXT, 'SUPER-ABCD-EFGH-JKLM')).rejects.toBeInstanceOf(OldCode);
		await fresh.keys.openWithCode(fresh.who, NEXT, code);
		expect(fresh.key()).toBe(phone.key());
		expect(await w.device('anna').signIn(NEXT)).toBe(true);
	});

	it('geht es ohne beides neu los, und das alte Gerät holt sich den neuen Schlüssel', async () => {
		const { device: phone } = await w.register('anna', PASSWORD);
		await adminSets('anna', NEXT);
		const fresh = w.device('anna');
		const code = fresh.keys.newCode();
		await fresh.keys.beginAnew(fresh.who, NEXT, code);
		const old = phone.key()!;
		expect(fresh.key()).not.toBe(old);
		expect(fresh.moved).toEqual([]);
		expect(await phone.signIn(NEXT)).toBe(true);
		// It still has the one before: whatever that opens, the finance plan too, comes along
		expect([phone.moved, phone.memory.accounts.get('anna')!.earlier?.map((k) => k.id)]).toEqual([[[old, fresh.key()]], [old]]);
		expect(phone.key()).toBe(fresh.key());
		await w.device('anna').keys.recover('anna', code, PASSWORD);
	});
});

describe('Neu anfangen, obwohl der Schlüssel noch da ist', () => {
	it('nimmt mit, was der alte geöffnet hat, auch auf einem Gerät, das ihn nur vom Server kennt', async () => {
		const { device: phone } = await w.register('anna', PASSWORD);
		const before = phone.key()!, fresh = w.device('anna');
		await fresh.keys.beginAnew(fresh.who, PASSWORD, fresh.keys.newCode());
		expect(fresh.moved).toEqual([[before, fresh.key()]]);
		expect(fresh.memory.accounts.get('anna')!.earlier?.map((k) => k.id)).toEqual([before]);
	});
});

describe('Ein Konto von früher', () => {
	beforeEach(() => w.old('anna', PASSWORD));

	it('ist nach der nächsten Anmeldung umgestellt', async () => {
		const phone = w.device('anna');
		expect(await phone.signIn(PASSWORD)).toBe(true);
		expect(w.accounts.get('anna')!.login).not.toBeNull();
		expect(phone.coded()).toBe(false);
		const other = w.device('anna');
		expect([await other.signIn(PASSWORD), other.key()]).toEqual([true, phone.key()]);
	});

	it('fragt ein Gerät, das noch angemeldet ist, einmal nach dem Passwort', async () => {
		const phone = w.device('anna');
		await expect(phone.keys.open(phone.who, 'falsch geraten')).rejects.toThrow('password_wrong');
		expect(await phone.keys.open(phone.who, PASSWORD)).toBe(true);
		expect(phone.key()).not.toBeNull();
	});

	it('kommt mit dem alten Code nur noch ins Konto, bis es einen neuen hat', async () => {
		const phone = w.device('anna');
		await phone.signIn(PASSWORD);
		const code = phone.keys.newCode();
		await phone.keys.setCode(phone.who, PASSWORD, code);
		expect(phone.coded()).toBe(true);
		await expect(phone.keys.recover('anna', 'SUPER-ABCD-EFGH-JKLM', NEXT)).rejects.toThrow('recovery_wrong');
		await phone.keys.recover('anna', code, NEXT);
		const other = w.device('anna');
		expect([await other.signIn(NEXT), other.key()]).toEqual([true, phone.key()]);
	});

	it('bekommt beim Zurücksetzen mit dem alten Code gleich einen neuen, der beides kann', async () => {
		const code = await w.device('anna').keys.recover('anna', 'super abcd efgh jklm', NEXT);
		expect(code).toMatch(/^FULMIO-/);
		const phone = w.device('anna');
		expect([await phone.signIn(NEXT), phone.coded()]).toEqual([true, true]);
		await phone.keys.recover('anna', code, PASSWORD);
		const other = w.device('anna');
		expect([await other.signIn(PASSWORD), other.key()]).toEqual([true, phone.key()]);
	});

	it('verliert seinen Schlüssel nicht, wenn es sich mit dem alten Code zurücksetzt', async () => {
		const phone = w.device('anna');
		await phone.signIn(PASSWORD);
		await w.device('anna').keys.recover('anna', 'SUPER-ABCD-EFGH-JKLM', NEXT);
		const fresh = w.device('anna');
		expect(await fresh.signIn(NEXT)).toBe(false);
		expect([await phone.signIn(NEXT), await fresh.keys.open(fresh.who, NEXT)]).toEqual([true, true]);
		expect(fresh.key()).toBe(phone.key());
	});
});

describe('Zwei Geräte', () => {
	it('die im selben Moment beginnen, haben danach denselben Schlüssel', async () => {
		await w.old('anna', PASSWORD);
		const [one, two] = [w.device('anna'), w.device('anna')];
		expect(await Promise.all([one.keys.open(one.who, PASSWORD), two.keys.open(two.who, PASSWORD)]).catch(() => 'einer war schneller')).toBeDefined();
		// Whoever was turned away tries again, with the account recognised in the new way by now
		expect([await one.keys.open(one.who, PASSWORD), await two.keys.open(two.who, PASSWORD)]).toEqual([true, true]);
		expect(one.key()).toBe(two.key());
	});

	it('die sich beim ersten Schlüssel überholen, nehmen den, der zuerst da war', async () => {
		await w.old('anna', PASSWORD);
		const [one, two] = [w.device('anna'), w.device('anna')];
		one.api.put = async (body) => {
			one.api.put = one.real.put;
			await two.keys.open(two.who, PASSWORD);
			return one.real.put(body);
		};
		expect(await one.keys.open(one.who, PASSWORD)).toBe(true);
		expect(one.key()).toBe(two.key());
	});

	it('die sich beim Neuanfang überholen, überschreiben einander nicht', async () => {
		const { device: phone } = await w.register('anna', PASSWORD);
		phone.api.put = async (body) => {
			const other = w.device('anna');
			await other.keys.beginAnew(other.who, PASSWORD, other.keys.newCode());
			return phone.real.put(body);
		};
		await expect(phone.keys.beginAnew(phone.who, PASSWORD, phone.keys.newCode())).rejects.toBeInstanceOf(Moved);
	});
});

describe('Nichts davon', () => {
	it('verrät dem Server Passwort, Code oder Schlüssel, egal was jemand tut', async () => {
		await w.old('ben', PASSWORD);
		const { device: phone, code } = await w.register('anna', PASSWORD);
		await phone.keys.changePassword(phone.who, PASSWORD, NEXT);
		const later = phone.keys.newCode();
		await phone.keys.setCode(phone.who, NEXT, later);
		const last = await phone.keys.recover('anna', later, PASSWORD);
		await phone.keys.beginAnew(phone.who, PASSWORD, phone.keys.newCode());
		const ben = w.device('ben');
		await ben.signIn(PASSWORD);
		const roots = [phone, ben].map((d) => b64(d.memory.accounts.get(d.who.id)!.raw));
		const all = w.sent.join('\n');
		for (const secret of [PASSWORD, NEXT, ...roots, ...[code, later, last].flatMap((c) => [c, c.slice(7), c.slice(7).replace(/-/g, '')])]) expect(all).not.toContain(secret);
		expect(w.sent.length).toBeGreaterThan(10);
	});

	it('legt nach dem Abmelden noch etwas ab', async () => {
		await w.old('anna', PASSWORD);
		const phone = w.device('anna');
		phone.here.signedIn = false;
		await phone.signIn(PASSWORD);
		expect(phone.memory.accounts.size).toBe(0);
	});
});

describe('Ein übernommener Server', () => {
	it('bekommt das Passwort auch dann nicht, wenn er ein Konto für alt erklärt', async () => {
		const { device: phone } = await w.register('anna', PASSWORD);
		const before = w.sent.length;
		phone.api.salt = async () => ({ old: '$2a$10$abcdefghijklmnopqrstuu' });
		await phone.signIn(PASSWORD).catch(() => {});
		// Nor does he get something that is quicker to guess
		phone.api.salt = async () => ({ old: '$2a$04$abcdefghijklmnopqrstuu' });
		await expect(phone.keys.show('anna', PASSWORD)).rejects.toThrow('old salt');
		for (const salt of ['AAAA', undefined]) {
			phone.api.salt = async () => ({ salt });
			await expect(phone.keys.show('anna', PASSWORD)).rejects.toThrow('salt');
		}
		expect(w.sent.slice(before).join()).not.toContain(PASSWORD);
	});

	it('kann keinen eigenen Schlüssel unterschieben', async () => {
		const { device: phone } = await w.register('anna', PASSWORD);
		await w.register('mallory', NEXT);
		const theirs = w.accounts.get('mallory')!.key!;
		const known = phone.key();
		// One they know, or theirs under the name of the real one
		for (const key of [theirs, { ...theirs, id: known! }]) {
			const fresh = w.device('anna');
			fresh.api.open = phone.api.open = async () => ({ key, crew_only: false });
			expect(await fresh.keys.open(fresh.who, PASSWORD)).toBe(false);
			expect(fresh.key()).toBeNull();
			await phone.keys.open(phone.who, PASSWORD).catch(() => {});
			expect(phone.key()).toBe(known);
		}
	});

	it('bringt kein Gerät dazu, seinen Schlüssel wegzuwerfen, wenn er ihn verschweigt', async () => {
		const { device: phone } = await w.register('anna', PASSWORD);
		const known = phone.key();
		const put = vi.fn(async () => {});
		phone.api.open = async () => ({ key: null, crew_only: false });
		phone.api.put = put;
		expect(await phone.keys.open(phone.who, PASSWORD)).toBe(true);
		expect(phone.key()).toBe(known);
		expect(put).toHaveBeenCalledWith(expect.objectContaining({ was: '', key: expect.objectContaining({ id: known }) }));
	});
});
