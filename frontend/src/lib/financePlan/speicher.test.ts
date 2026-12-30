import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnfrage } from './anfrage';
import { newAccountKey, type AccountKey } from '../account/secrets';
import type { Pass, PlanKeyShown } from '../account/planKey';
import { newCode } from '../crypto/keySlots';
import { deriveKey, encrypt, encryptV2, newDataKey, newSalt, normalizeFinanceCode, wrapSlot, type EnvelopeV2 } from './envelope';
import { beispielDaten, normalize, type FinanzDaten } from './model';
import type { SchluesselSpeicher } from './schluesselSpeicher';
import { createSitzung, type Sitzung } from './sitzung';
import { createSpeicher, type GeheimnisArt, type GeheimnisFrage, type Konto, type Speicher, type SpeicherFragen } from './speicher';

/*
 * Several devices and accounts against a server in memory. The server only sees envelopes and wrapped
 * keys, like the real one. Keys from passwords are really derived (600,000 rounds), each takes about a tenth of a second.
 */

/** Of the finance plan, from before December 30, 2026 */
const PW = 'ein-gutes-passwort';
/** Of Fulmio */
const FULMIO = 'drei nasse Hunde';

class Server {
	plan: { id: string; version: number; data: string | null; von: string | null } | null = null;
	mitglieder = [{ user_id: 'anna', username: 'Anna' }, { user_id: 'ben', username: 'Ben' }];
	/** The data key per member, and the code for the next one */
	schluessel = new Map<string, PlanKeyShown>();
	pass: Pass | null = null;
	/** Everything that has arrived */
	gesehen = '';
	fruehere: { version: number; data: string; saved_by: string | null; checkpoint: boolean }[] = [];
	log: string[] = [];
	/** 'weg': no connection, 'antwort': arrives, but the response gets lost */
	stoerung: 'weg' | 'antwort' | null = null;
	/** this account now belongs to a different plan (or to none: null) */
	verschoben = new Map<string, string | null>();

	fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
		const user = String((init.headers as Record<string, string>).Authorization).slice(7), path = url.replace('http://api', ''), method = init.method ?? 'GET';
		this.log.push(`${user} ${method} ${path}`);
		if (this.stoerung === 'weg') throw new TypeError('Failed to fetch');
		const antwort = this.antwort(user, method, path, init.body as string);
		if (this.stoerung === 'antwort') throw new TypeError('Failed to fetch');
		return Response.json(antwort.body, { status: antwort.status });
	};
	private antwort(user: string, method: string, path: string, body?: string): { status: number; body: unknown } {
		const p = this.plan;
		this.gesehen += body ?? '';
		if (path === '/finance-plan/key') {
			this.schluessel.set(user, JSON.parse(body!).key);
			if (this.mitglieder.every((m) => this.schluessel.has(m.user_id))) this.pass = null;
			return { status: 200, body: { ok: true } };
		}
		if (path === '/finance-plan/pass') {
			this.pass = JSON.parse(body!).pass;
			return { status: 200, body: { ok: true } };
		}
		if (method === 'PUT') {
			const sent = JSON.parse(body!) as { data: string; base_version: number; plan_id: string | null; checkpoint: boolean; key?: PlanKeyShown };
			if (this.verschoben.has(user) && sent.plan_id) return { status: 409, body: { plan_changed: true, id: this.verschoben.get(user) } };
			if (p && sent.plan_id && sent.plan_id !== p.id) return { status: 409, body: { plan_changed: true, id: p.id } };
			if (p && sent.base_version !== p.version) return { status: 409, body: {} };
			// What nobody could open must not get in (finance_plan_repository.go)
			const env = JSON.parse(sent.data) as EnvelopeV2;
			if (!sent.key && !this.schluessel.has(user) && !env.keys.some((k) => k.type === 'password')) return { status: 400, body: { error: 'unverschlüsselt' } };
			if (sent.key) this.schluessel.set(user, sent.key);
			if (p?.data) this.fruehere.push({ version: p.version, data: p.data, saved_by: p.von, checkpoint: sent.checkpoint });
			this.plan = { id: p?.id ?? 'plan', version: (p?.version ?? 0) + 1, data: sent.data, von: user };
			return { status: 200, body: { id: this.plan.id, version: this.plan.version } };
		}
		if (path === '/finance-plan/version') return { status: 200, body: { id: p?.id ?? null, version: p?.version ?? 0 } };
		if (path === '/finance-plan/versions') return { status: 200, body: { versions: this.fruehere.map((v) => ({ version: v.version, saved_at: '2026-12-01T10:00:00Z', saved_by: v.saved_by, replaced_at: '2026-12-02T10:00:00Z' })).reverse() } };
		const frueher = /versions\/(\d+)/.exec(path);
		if (frueher) return { status: 200, body: { data: this.fruehere.find((v) => v.version === +frueher[1])!.data } };
		return { status: 200, body: { plan: p && { id: p.id, version: p.version, data: p.data, members: this.mitglieder.map((m) => ({ ...m, has_key: this.schluessel.has(m.user_id) })), data_updated_by: p.von, key: this.schluessel.get(user) ?? null, ...(!this.schluessel.has(user) && { pass: this.pass }) } } };
	}
}

/** The accounts, as account/accountKeys.ts sees to them */
class Konten {
	alle = new Map<string, { passwort: string; key: AccountKey; code: string | null; /** The password opens the key */ passt: boolean }>();
	async von(user: string) {
		if (!this.alle.has(user)) this.alle.set(user, { passwort: FULMIO, key: await newAccountKey(), code: 'FULMIO-1', passt: true });
		return this.alle.get(user)!;
	}
}

/** What stays on a device when the page is closed */
class Geraet {
	/** null: signed in since before, the Fulmio password was not at hand yet */
	konto: { key: AccountKey; fruehere: AccountKey[] } | null = null;
	lokal = new Map<string, string>();
	keys = new Map<string, unknown>();
	storage = {
		getItem: (k: string) => this.lokal.get(k) ?? null,
		setItem: (k: string, v: string) => void this.lokal.set(k, v),
		removeItem: (k: string) => void this.lokal.delete(k),
	};
	schluessel: SchluesselSpeicher = {
		get: async (k) => this.keys.get(k),
		set: async (k, v) => this.keys.set(k, v),
		del: async (k) => this.keys.delete(k),
		keys: async () => [...this.keys.keys()],
	};
}

function kontoAuf(geraet: Geraet, user: string): Konto {
	const nimm = (key: AccountKey) => void (geraet.konto?.key.id === key.id || (geraet.konto = { key, fruehere: geraet.konto ? [geraet.konto.key, ...geraet.konto.fruehere] : [] }));
	const pruefe = async (passwort: string) => {
		const k = await konten.von(user);
		if (passwort !== k.passwort) throw new Error('Das Passwort stimmt nicht.');
		return k;
	};
	return {
		schluessel: async () => geraet.konto && { ...geraet.konto, mitCode: !!(await konten.von(user)).code },
		async oeffnen(passwort) {
			const k = await pruefe(passwort);
			k.passt ||= geraet.konto?.key.id === k.key.id;
			if (k.passt) nimm(k.key);
			return k.passt;
		},
		async oeffnenMitCode(passwort, code) {
			const k = await pruefe(passwort);
			if (code !== k.code) throw new Error('Der Code passt nicht.');
			k.passt = true;
			nimm(k.key);
		},
		async neuAnfangen(passwort, code) {
			Object.assign(await pruefe(passwort), { key: await newAccountKey(), code, passt: true });
			nimm((await konten.von(user)).key);
		},
		neuerCode: () => 'FULMIO-2',
		codeSetzen: async (passwort, code) => void ((await pruefe(passwort)).code = code),
	};
}

interface Seite {
	sitzung: Sitzung;
	speicher: Speicher;
	/** questions asked and messages, in order */
	gefragt: string[];
	meldungen: string[];
	/** Codes that were shown: of the account, and to let somebody in */
	code: string | null;
	einlass: string | null;
	neuGeladen: number;
	dateien: string[];
}

let server: Server, konten: Konten, offeneSeiten: Seite[];

type Antwort = [art: GeheimnisArt | 'nichts', eingabe?: string];

/** Opens the finance plan on a device. `antworten` to the questions in order: which way, and what somebody types. `angemeldet: false`: since before December 30, 2026 */
async function oeffne(geraet: Geraet, { user = 'anna', antworten = [] as Antwort[], ja = true, version = null as string | null, angemeldet = true } = {}): Promise<Seite> {
	vi.stubGlobal('localStorage', geraet.storage);
	if (angemeldet && (await konten.von(user)).passt) await kontoAuf(geraet, user).oeffnen((await konten.von(user)).passwort);
	const seite = { gefragt: [], meldungen: [], code: null, einlass: null, neuGeladen: 0, dateien: [] } as unknown as Seite;
	const fragen: SpeicherFragen = {
		async geheimnis<T>(frage: GeheimnisFrage<T>) {
			seite.gefragt.push(frage.wege.map((w) => w.art).join('/'));
			const [art, eingabe] = antworten.shift() ?? ['nichts'];
			const weg = frage.wege.find((w) => w.art === art);
			if (art !== 'nichts' && !weg) throw new Error(`${art} geht hier nicht, nur ${seite.gefragt.at(-1)}`);
			return weg ? weg.pruefen(eingabe!) : null;
		},
		async code(frage) {
			seite.gefragt.push(frage.passwort ? 'Code mit Passwort' : 'Code');
			seite.code = frage.code;
			await frage.anlegen(frage.passwort ? FULMIO : '');
			return true;
		},
		einlass: (frage) => void ([seite.einlass] = [frage.code]),
		bestaetigen: async (frage) => (seite.gefragt.push(frage.titel), ja),
		version: async (liste) => version ?? liste[0].wert,
		gesperrt: (grund) => void seite.gefragt.push(`Gesperrt: ${grund.titel}`),
		offen: () => false,
		melde: (text) => void seite.meldungen.push(text),
		aenderungen: (satz, liste, nachsatz) => void seite.meldungen.push(`${satz}: ${liste.map((x) => x.text).join(' | ')}${nachsatz ?? ''}`),
	};
	const da: { speicher?: Speicher } = {};
	seite.sitzung = createSitzung({ userId: user, speichern: (d) => da.speicher!.planen(d), merken: () => da.speicher!.merken(), melde: (t) => void seite.meldungen.push(t), zeigeWirkung() {} });
	seite.speicher = da.speicher = createSpeicher(
		{ konto: kontoAuf(geraet, user), anfrage: createAnfrage({ apiBaseUrl: 'http://api', getToken: () => user, onSessionExpired() {} }), userId: user, getToken: () => user, onSessionExpired() {}, neuLaden: () => void seite.neuGeladen++, download: (name) => void seite.dateien.push(name), schluessel: geraet.schluessel },
		seite.sitzung,
		fragen
	);
	offeneSeiten.push(seite);
	await seite.speicher.start();
	return seite;
}
/** Close the page without anything else going out */
const schliesse = (s: Seite) => {
	s.speicher.abgemeldet = () => {};
	offeneSeiten = offeneSeiten.filter((x) => x !== s);
};
const speichere = async (s: Seite) => {
	await s.speicher.flush();
	await vi.waitFor(() => expect(s.speicher.status.state).toMatchObject({ speichert: false, offen: false }));
};
const benenne = (s: Seite, id: string, name: string) => s.sitzung.imSzenario((sz) => void (sz.posten.find((p) => p.id === id)!.name = name), { ziele: [] });
const posten = (d: FinanzDaten | null) => d?.szenarien[0].posten.map((p) => p.name) ?? null;
const ids = (s: Seite) => s.sitzung.daten()!.szenarien[0].posten.map((p) => p.id);

/** A set-up plan with sample data */
async function eingerichtet() {
	const a = new Geraet(), s = await oeffne(a);
	s.sitzung.anlegen(normalize(beispielDaten()));
	await speichere(s);
	return { a, s };
}
/** Ben is in, with a code from Anna */
async function mitBen() {
	const { a, s } = await eingerichtet(), b = new Geraet();
	vi.stubGlobal('localStorage', a.storage);
	await s.speicher.hereinlassen();
	return { a, s, b, ben: await oeffne(b, { user: 'ben', antworten: [['einlass', s.einlass!]] }) };
}
/** A plan as the app saved it until December 30, 2026, and what a device from then has of it */
async function vonFrueher() {
	const { raw, key } = await newDataKey(), code = `PLAN-${newCode(16)}`, [salt, codeSalt] = [newSalt(), newSalt()];
	const kek = await deriveKey(PW, salt, 600000);
	const keys = [await wrapSlot(raw, kek, 'password', salt, 600000), await wrapSlot(raw, await deriveKey(normalizeFinanceCode(code)!, codeSalt, 600000), 'recovery', codeSalt, 600000)];
	const daten = normalize(beispielDaten());
	server.plan = { id: 'plan', version: 3, data: await encryptV2(daten, key, keys), von: 'anna' };
	const geraet = (user: string) => {
		const g = new Geraet();
		g.keys.set(`sa-key:${user}:${salt}`, kek);
		g.lokal.set(`finanzplan:daten:superapp:${user}`, JSON.stringify({ unsynced: false, data: daten }));
		g.lokal.set(`finanzplan:superapp-meta:${user}`, JSON.stringify({ planId: 'plan', version: 3, salt, iter: 600000, keys }));
		return g;
	};
	return { code, daten, geraet };
}
const zugaenge = () => (JSON.parse(server.plan!.data!) as EnvelopeV2).keys.map((k) => k.type);

beforeEach(() => {
	server = new Server();
	konten = new Konten();
	offeneSeiten = [];
	vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
	for (const s of offeneSeiten) s.sitzung.destroy();
	vi.unstubAllGlobals();
});

describe('Einrichten und Öffnen', () => {
	it('fragt nichts und speichert gleich einen leeren, verschlüsselten Stand', async () => {
		const s = await oeffne(new Geraet());
		expect(s.gefragt).toEqual([]);
		expect(s.speicher.status.state).toMatchObject({ modus: 'offen', offen: false, fehler: null, mitCode: true, gesichert: true, bereit: true });
		expect(JSON.parse(server.plan!.data!)).toMatchObject({ v: 2, keys: [] });
		expect(server.schluessel.has('anna')).toBe(true);
	});

	it('verlangt vorher einen Recovery-Code, wenn der alte nur das Konto rettet', async () => {
		(await konten.von('anna')).code = null;
		const s = await oeffne(new Geraet());
		expect(s.gefragt).toEqual(['Code mit Passwort']);
		expect([(await konten.von('anna')).code, s.speicher.status.state.mitCode]).toEqual([s.code, true]);
	});

	it('schickt nie etwas im Klartext, auch keinen Schlüssel und keinen Code', async () => {
		const { s } = await mitBen();
		await speichere(s);
		expect(server.gesehen).not.toMatch(/Gehalt|Miete|szenarien/);
		for (const geheim of [s.einlass!, s.einlass!.replace(/-/g, ''), FULMIO]) expect(server.gesehen).not.toContain(geheim);
	});

	it('öffnet auf jedem Gerät desselben Kontos ohne Frage', async () => {
		const { a, s } = await eingerichtet();
		schliesse(s);
		for (const geraet of [a, new Geraet(), new Geraet()]) {
			const wieder = await oeffne(geraet);
			expect(wieder.gefragt).toEqual([]);
			expect(posten(wieder.sitzung.daten())).toEqual(posten(s.sitzung.daten()));
		}
	});

	it('fragt ein Gerät, das schon vorher angemeldet war, einmal nach dem Fulmio-Passwort', async () => {
		const { s } = await eingerichtet(), g = new Geraet();
		await expect(oeffne(g, { angemeldet: false, antworten: [['fulmio', 'falsch']] })).rejects.toThrow('Das Passwort stimmt nicht.');
		const t = await oeffne(g, { angemeldet: false, antworten: [['fulmio', FULMIO]] });
		expect([t.gefragt, posten(t.sitzung.daten())]).toEqual([['fulmio'], posten(s.sitzung.daten())]);
		schliesse(t);
		expect((await oeffne(g, { angemeldet: false })).gefragt).toEqual([]);
	});

	it('merkt sich das gezeigte Szenario je Gerät, ohne zu speichern', async () => {
		const { a, s } = await eingerichtet();
		s.sitzung.szenarioKopieren('Zweites');
		await speichere(s);
		const erstes = s.sitzung.daten()!.szenarien[0].id, vorher = server.plan!.version;
		s.sitzung.szenarioZeigen(erstes);
		schliesse(s);
		expect((await oeffne(a)).sitzung.daten()!.aktivesSzenario).toBe(erstes);
		expect(server.plan!.version).toBe(vorher);
	});
});

describe('Gleichzeitige Änderungen', () => {
	it('führt sie zusammen und sagt, was der andere geändert hat', async () => {
		const { a, s, ben } = await mitBen();
		const [erster, zweiter] = ids(s);
		benenne(ben, zweiter, 'Von Ben');
		await speichere(ben);
		vi.stubGlobal('localStorage', a.storage);
		benenne(s, erster, 'Von Anna');
		await speichere(s);
		expect(posten(s.sitzung.daten())).toEqual(expect.arrayContaining(['Von Anna', 'Von Ben']));
		expect(s.meldungen.at(-1)).toMatch(/^Ben hat gleichzeitig geändert: .*Von Ben.* Beides ist jetzt zusammengeführt/);
		// Undo only takes back its own
		s.sitzung.undo();
		expect(posten(s.sitzung.daten())).toContain('Von Ben');
		expect(posten(s.sitzung.daten())).not.toContain('Von Anna');
	});

	it('holt beim Nachsehen, was drüben gespeichert wurde, und fragt sonst nur die Version', async () => {
		const { a, s, ben } = await mitBen();
		benenne(ben, ids(ben)[0], 'Von Ben');
		await speichere(ben);
		vi.stubGlobal('localStorage', a.storage);
		await s.speicher.nachsehen();
		expect(posten(s.sitzung.daten())).toContain('Von Ben');
		expect(s.meldungen.at(-1)).toMatch(/^Neu von Ben: /);
		server.log = [];
		await s.speicher.nachsehen();
		expect(server.log).toEqual(['anna GET /finance-plan/version']);
	});

	it('nimmt sie auch bei offener Seite nicht wieder auf', async () => {
		const { s } = await eingerichtet();
		benenne(s, ids(s)[0], 'Versehen');
		server.stoerung = 'antwort';
		await s.speicher.flush();
		server.stoerung = null;
		s.sitzung.undo();
		await s.speicher.erneutSpeichern();
		await vi.waitFor(() => expect(s.speicher.status.state).toMatchObject({ speichert: false, offen: false, fehler: null }));
		expect(posten(s.sitzung.daten())).not.toContain('Versehen');
		expect(posten((await oeffne(new Geraet())).sitzung.daten())).not.toContain('Versehen');
	});

	it('nimmt eine zurückgenommene Änderung nicht wieder auf, wenn nur die Antwort verloren ging', async () => {
		const { a, s } = await eingerichtet();
		benenne(s, ids(s)[0], 'Versehen');
		server.stoerung = 'antwort';
		await s.speicher.flush();
		expect(s.speicher.status.state).toMatchObject({ offen: true, fehler: 'Keine Verbindung zu Fulmio.' });
		s.sitzung.undo();
		schliesse(s);
		server.stoerung = null;
		const wieder = await oeffne(a);
		expect(posten(wieder.sitzung.daten())).not.toContain('Versehen');
		await speichere(wieder);
		expect(posten((await oeffne(new Geraet())).sitzung.daten())).not.toContain('Versehen');
	});
});

describe('Ohne Netz', () => {
	it('startet mit dem Stand vom Gerät und holt das Speichern nach', async () => {
		const { a, s } = await eingerichtet();
		schliesse(s);
		server.stoerung = 'weg';
		const offline = await oeffne(a);
		expect(offline.speicher.status.state).toMatchObject({ modus: 'offen', fehler: 'Keine Verbindung zu Fulmio.' });
		benenne(offline, ids(offline)[0], 'Im Zug');
		await offline.speicher.flush();
		server.stoerung = null;
		offline.speicher.online();
		await vi.waitFor(() => expect(offline.speicher.status.state).toMatchObject({ offen: false, speichert: false, fehler: null }));
		expect(posten((await oeffne(new Geraet())).sitzung.daten())).toContain('Im Zug');
	});

	it('führt Ungespeichertes beim nächsten Öffnen mit dem neueren Stand zusammen', async () => {
		const { a, s, ben: vorher, b } = await mitBen(), [erster, zweiter] = ids(s);
		schliesse(vorher);
		vi.stubGlobal('localStorage', a.storage);
		server.stoerung = 'weg';
		benenne(s, erster, 'Offline');
		await s.speicher.flush();
		schliesse(s);
		server.stoerung = null;
		const ben = await oeffne(b, { user: 'ben' });
		benenne(ben, zweiter, 'Von Ben');
		await speichere(ben);
		const wieder = await oeffne(a);
		expect(posten(wieder.sitzung.daten())).toEqual(expect.arrayContaining(['Offline', 'Von Ben']));
		expect(wieder.meldungen.at(-1)).toMatch(/^Ungesicherte Änderungen von diesem Gerät wiederhergestellt und mit dem neueren Stand zusammengeführt\. Neu von Ben: /);
	});

	it('sperrt ohne Stand auf dem Gerät', async () => {
		server.stoerung = 'weg';
		expect((await oeffne(new Geraet())).gefragt).toEqual(['Gesperrt: Keine Verbindung']);
	});
});

describe('Plan aus der Zeit mit eigenem Passwort', () => {
	it('öffnet auf einem bekannten Gerät ohne Frage und danach mit dem Fulmio-Passwort überall', async () => {
		const { geraet, daten } = await vonFrueher();
		server.mitglieder.pop();
		const a = geraet('anna'), s = await oeffne(a);
		expect([s.gefragt, s.meldungen]).toEqual([[], ['Deinen Finanzplan öffnet jetzt dein Fulmio-Passwort. Ein eigenes brauchst du dafür nicht mehr.']]);
		const neu = await oeffne(new Geraet());
		expect([neu.gefragt, posten(neu.sitzung.daten())]).toEqual([[], posten(daten)]);
		// The password from before goes with the next save, the code stays
		vi.stubGlobal('localStorage', a.storage);
		benenne(s, ids(s)[0], 'Neu');
		await speichere(s);
		expect(zugaenge()).toEqual(['recovery']);
	});

	it('fragt auf einem neuen Gerät ein letztes Mal nach dem alten Passwort, oder nach dem alten Code', async () => {
		const { code, daten } = await vonFrueher(), g = new Geraet();
		await expect(oeffne(new Geraet(), { antworten: [['frueher', 'falsch']] })).rejects.toThrow('Das Passwort passt nicht.');
		const s = await oeffne(g, { antworten: [['frueher', PW]] });
		expect([s.gefragt, posten(s.sitzung.daten())]).toEqual([['frueher/code'], posten(daten)]);
		expect((await oeffne(new Geraet())).gefragt).toEqual([]);
		const ben = await oeffne(new Geraet(), { user: 'ben', antworten: [['code', code.toLowerCase()]] });
		expect(ben.gefragt).toEqual(['frueher/einlass/code']);
		expect((await oeffne(new Geraet(), { user: 'ben' })).gefragt).toEqual([]);
	});

	it('sperrt niemanden aus, der noch nicht umgestellt ist', async () => {
		const { geraet } = await vonFrueher(), a = geraet('anna'), s = await oeffne(a);
		benenne(s, ids(s)[0], 'Von Anna');
		await speichere(s);
		expect(zugaenge()).toEqual(['password', 'recovery']);
		expect(s.speicher.status.state.warten).toEqual([]);
		const b = geraet('ben'), ben = await oeffne(b, { user: 'ben' });
		expect([ben.gefragt, posten(ben.sitzung.daten())![0]]).toEqual([[], 'Von Anna']);
		benenne(ben, ids(ben)[0], 'Von Ben');
		await speichere(ben);
		// Now nobody needs it any more
		vi.stubGlobal('localStorage', a.storage);
		await s.speicher.nachsehen();
		expect(posten(s.sitzung.daten())![0]).toBe('Von Ben');
		expect(zugaenge()).toEqual(['recovery']);
	});

	it('geht auch ohne Fulmio-Passwort weiter, bittet aber einmal darum', async () => {
		const { geraet } = await vonFrueher(), a = geraet('anna'), s = await oeffne(a, { angemeldet: false, antworten: [['fulmio', FULMIO]] });
		expect(s.gefragt).toEqual([]);
		expect(s.meldungen.at(-1)).toMatch(/Dafür brauchen wir es hier einmal/);
		benenne(s, ids(s)[0], 'Neu');
		await speichere(s);
		expect([server.schluessel.size, zugaenge(), s.speicher.status.state.gesichert]).toEqual([0, ['password', 'recovery'], false]);
		await s.speicher.kontoSichern();
		expect([server.schluessel.has('anna'), s.speicher.status.state.gesichert]).toEqual([true, true]);
		expect((await oeffne(new Geraet())).gefragt).toEqual([]);
	});

	it('startet auf einem bekannten Gerät auch ohne Netz', async () => {
		const { geraet, daten } = await vonFrueher(), a = geraet('anna');
		server.stoerung = 'weg';
		const s = await oeffne(a);
		expect([s.gefragt, posten(s.sitzung.daten())]).toEqual([[], posten(daten)]);
		benenne(s, ids(s)[0], 'Im Zug');
		server.stoerung = null;
		s.speicher.online();
		await vi.waitFor(() => expect(s.speicher.status.state).toMatchObject({ offen: false, speichert: false, fehler: null }));
		expect(posten((await oeffne(new Geraet())).sitzung.daten())).toContain('Im Zug');
	});

	it('stellt auch das älteste Format um, und beide Geräte öffnen es weiter', async () => {
		const salt = newSalt(), key = await deriveKey(PW, salt, 600000);
		server.plan = { id: 'plan', version: 3, data: await encrypt(normalize(beispielDaten()), key, salt, 600000), von: 'anna' };
		const b = new Geraet();
		b.keys.set(`sa-key:ben:${salt}`, key);
		const s = await oeffne(new Geraet(), { antworten: [['frueher', PW]] });
		expect([s.gefragt, zugaenge(), server.schluessel.has('anna')]).toEqual([['frueher'], ['password'], true]);
		const ben = await oeffne(b, { user: 'ben' });
		expect([ben.gefragt, posten(ben.sitzung.daten())]).toEqual([[], posten(s.sitzung.daten())]);
		expect((await oeffne(new Geraet(), { user: 'ben' })).gefragt).toEqual([]);
	});
});

describe('Teilen', () => {
	it('lässt mit einem Code herein, danach reicht das eigene Fulmio-Passwort', async () => {
		const { s, ben } = await mitBen();
		expect(ben.gefragt).toEqual(['einlass']);
		expect(posten(ben.sitzung.daten())).toEqual(posten(s.sitzung.daten()));
		expect(server.pass).toBeNull();
		expect((await oeffne(new Geraet(), { user: 'ben' })).gefragt).toEqual([]);
	});

	it('sagt, wer noch fehlt, und warum ein Code nicht passt', async () => {
		const { a, s } = await eingerichtet();
		schliesse(s);
		const wieder = await oeffne(a);
		expect(wieder.speicher.status.state.warten).toEqual(['Ben']);
		expect(wieder.meldungen.at(-1)).toBe('Ben kann den Plan noch nicht öffnen.');
		await expect(oeffne(new Geraet(), { user: 'ben', antworten: [['einlass', '0000-0000-0000']] })).rejects.toThrow('Gerade gibt es keinen Code für dich');
		vi.stubGlobal('localStorage', a.storage);
		await wieder.speicher.hereinlassen();
		await expect(oeffne(new Geraet(), { user: 'ben', antworten: [['einlass', '0000-0000-0000']] })).rejects.toThrow('Der Code passt nicht');
		await expect(oeffne(new Geraet(), { user: 'ben', antworten: [['einlass', 'zu kurz']] })).rejects.toThrow('Der Code passt nicht');
	});

	it('überschreibt nichts, wenn jemand nicht hineinkommt', async () => {
		await eingerichtet();
		const vorher = server.plan!.data, ben = await oeffne(new Geraet(), { user: 'ben' });
		expect(ben.gefragt).toEqual(['einlass', 'Gesperrt: Der Plan geht hier nicht auf']);
		ben.sitzung.anlegen(normalize(beispielDaten()));
		await ben.speicher.flush();
		expect(server.plan!.data).toBe(vorher);
	});
});

describe('Wenn das Passwort neu gesetzt wurde', () => {
	/** An admin has set it, no device with the key took part */
	const neuesPasswort = async () => void ((await konten.von('anna')).passt = false);

	it('hilft der Recovery-Code', async () => {
		const { s } = await eingerichtet();
		await neuesPasswort();
		const t = await oeffne(new Geraet(), { antworten: [['fulmio', FULMIO], ['code', 'FULMIO-1']] });
		expect([t.gefragt, posten(t.sitzung.daten())]).toEqual([['fulmio', 'code'], posten(s.sitzung.daten())]);
	});

	it('holt ein Gerät, das den Plan noch kennt, ihn unter den neuen Schlüssel', async () => {
		const { a, s } = await eingerichtet();
		server.mitglieder.pop();
		schliesse(s);
		await neuesPasswort();
		// Password and code are gone: begins anew, and cannot open the plan
		const neu = new Geraet(), t = await oeffne(neu, { antworten: [['fulmio', FULMIO], ['nichts']] });
		expect(t.gefragt).toEqual(['fulmio', 'code', 'Code', 'Gesperrt: Der Plan geht hier nicht auf']);
		schliesse(t);
		const wieder = await oeffne(a);
		expect([wieder.gefragt, posten(wieder.sitzung.daten())]).toEqual([[], posten(s.sitzung.daten())]);
		expect((await oeffne(neu)).gefragt).toEqual([]);
	});

	it('öffnet auch, was noch mit dem Schlüssel davor eingepackt ist', async () => {
		const { a, s } = await eingerichtet();
		schliesse(s);
		a.keys.clear();
		await kontoAuf(a, 'anna').neuAnfangen(FULMIO, 'FULMIO-3');
		const wieder = await oeffne(a);
		expect([wieder.gefragt, posten(wieder.sitzung.daten())]).toEqual([[], posten(s.sitzung.daten())]);
		expect(server.schluessel.get('anna')!.key_id).toBe((await konten.von('anna')).key.id);
	});
});

describe('Frühere Stände, Zurücksetzen, anderer Plan', () => {
	it('holt einen früheren Stand zurück und hebt den ersetzten auf', async () => {
		const { s } = await eingerichtet(), vorher = posten(s.sitzung.daten());
		benenne(s, ids(s)[0], 'Später bereut');
		await speichere(s);
		await s.speicher.zurueckholen();
		expect(posten(s.sitzung.daten())).toEqual(vorher);
		await speichere(s);
		expect(server.fruehere.at(-1)!.checkpoint).toBe(true);
		s.sitzung.undo();
		expect(posten(s.sitzung.daten())).toContain('Später bereut');
	});

	it('leert den Plan nur auf Wunsch und hebt den letzten Stand auf', async () => {
		const { a, s } = await eingerichtet();
		await s.speicher.zuruecksetzen();
		expect(s.sitzung.daten()).toBeNull();
		expect(server.fruehere.at(-1)!.checkpoint).toBe(true);
		schliesse(s);
		expect((await oeffne(a)).sitzung.daten()).toBeNull();
	});

	it('speichert nach einem Wechsel des Plans nichts mehr und bietet Offenes als Datei an', async () => {
		const { a, s } = await eingerichtet();
		server.verschoben.set('anna', 'anderer');
		benenne(s, ids(s)[0], 'Zu spät');
		const vorher = server.plan!.data;
		await s.speicher.flush();
		expect(server.plan!.data).toBe(vorher);
		expect(s.neuGeladen).toBe(1);
		schliesse(s);
		server.verschoben.clear();
		server.plan = null;
		server.plan = { id: 'anderer', version: 1, data: null, von: null };
		const neu = await oeffne(a);
		expect(neu.gefragt).toEqual(['Änderungen am bisherigen Plan']);
		expect(neu.dateien).toHaveLength(1);
		expect(neu.sitzung.daten()).toBeNull();
	});
});
