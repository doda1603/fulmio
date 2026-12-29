import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnfrage } from './anfrage';
import { decrypt, deriveKey, encrypt, newSalt, openSlot, type EnvelopeV2 } from './envelope';
import { beispielDaten, normalize, type FinanzDaten } from './model';
import type { SchluesselSpeicher } from './schluesselSpeicher';
import { createSitzung, type Sitzung } from './sitzung';
import { createSpeicher, type PasswortFrage, type Speicher, type SpeicherFragen } from './speicher';

/*
 * Several devices and accounts against a server in memory. The server only sees envelopes, like the real one. The
 * keys are really derived (600,000 rounds), so every password entry takes about a tenth of a second.
 */

const PW = 'ein-gutes-passwort', NEU = 'ein-neues-passwort';

class Server {
	plan: { id: string; version: number; data: string | null; von: string | null } | null = null;
	mitglieder = [{ user_id: 'anna', username: 'Anna' }, { user_id: 'ben', username: 'Ben' }];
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
		if (method === 'PUT') {
			const sent = JSON.parse(body!) as { data: string; base_version: number; plan_id: string | null; checkpoint: boolean };
			if (this.verschoben.has(user) && sent.plan_id) return { status: 409, body: { plan_changed: true, id: this.verschoben.get(user) } };
			if (p && sent.plan_id && sent.plan_id !== p.id) return { status: 409, body: { plan_changed: true, id: p.id } };
			if (p && sent.base_version !== p.version) return { status: 409, body: {} };
			if (p?.data) this.fruehere.push({ version: p.version, data: p.data, saved_by: p.von, checkpoint: sent.checkpoint });
			this.plan = { id: p?.id ?? 'plan', version: (p?.version ?? 0) + 1, data: sent.data, von: user };
			return { status: 200, body: { id: this.plan.id, version: this.plan.version } };
		}
		if (path === '/finance-plan/version') return { status: 200, body: { id: p?.id ?? null, version: p?.version ?? 0 } };
		if (path === '/finance-plan/versions') return { status: 200, body: { versions: this.fruehere.map((v) => ({ version: v.version, saved_at: '2026-12-01T10:00:00Z', saved_by: v.saved_by, replaced_at: '2026-12-02T10:00:00Z' })).reverse() } };
		const frueher = /versions\/(\d+)/.exec(path);
		if (frueher) return { status: 200, body: { data: this.fruehere.find((v) => v.version === +frueher[1])!.data } };
		return { status: 200, body: { plan: p && { id: p.id, version: p.version, data: p.data, members: this.mitglieder, data_updated_by: p.von } } };
	}
}

/** What stays on a device when the page is closed */
class Geraet {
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

interface Seite {
	sitzung: Sitzung;
	speicher: Speicher;
	/** questions asked and messages, in order */
	gefragt: string[];
	meldungen: string[];
	code: string | null;
	neuGeladen: number;
	dateien: string[];
}

let server: Server, offeneSeiten: Seite[];

/** Opens the finance plan on a device. `passwoerter` answers the questions in order, `code:…` takes the way via the code */
async function oeffne(geraet: Geraet, { user = 'anna', passwoerter = [] as string[], ja = true, version = null as string | null } = {}): Promise<Seite> {
	vi.stubGlobal('localStorage', geraet.storage);
	const antworten = [...passwoerter];
	const seite = { gefragt: [], meldungen: [], code: null, neuGeladen: 0, dateien: [] } as unknown as Seite;
	const fragen: SpeicherFragen = {
		async passwort<T>(frage: PasswortFrage<T>) {
			seite.gefragt.push(frage.titel);
			const eingabe = antworten.shift();
			if (eingabe === undefined) return null;
			const mitCode = eingabe.startsWith('code:');
			return { wert: await (mitCode ? frage.code! : frage).pruefen(eingabe.replace('code:', '')), mitCode };
		},
		async code(frage) {
			seite.gefragt.push('Code');
			seite.code = frage.code;
			await frage.anlegen();
			return true;
		},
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
		{ anfrage: createAnfrage({ apiBaseUrl: 'http://api', getToken: () => user, onSessionExpired() {} }), userId: user, getToken: () => user, onSessionExpired() {}, neuLaden: () => void seite.neuGeladen++, download: (name) => void seite.dateien.push(name), schluessel: geraet.schluessel },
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
	const a = new Geraet(), s = await oeffne(a, { passwoerter: [PW] });
	s.sitzung.anlegen(normalize(beispielDaten()));
	await speichere(s);
	return { a, s };
}

beforeEach(() => {
	server = new Server();
	offeneSeiten = [];
	vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
	for (const s of offeneSeiten) s.sitzung.destroy();
	vi.unstubAllGlobals();
});

describe('Einrichten und Öffnen', () => {
	it('legt Passwort und Code fest und speichert gleich einen leeren, verschlüsselten Stand', async () => {
		const s = await oeffne(new Geraet(), { passwoerter: [PW] });
		expect(s.gefragt).toEqual(['Finanzplan-Passwort festlegen', 'Code']);
		expect(s.speicher.status.state).toMatchObject({ modus: 'offen', offen: false, fehler: null, hatCode: true, bereit: true });
		const env = JSON.parse(server.plan!.data!) as EnvelopeV2;
		expect(env).toMatchObject({ v: 2, keys: [{ type: 'password' }, { type: 'recovery' }] });
		await expect(openSlot(env, s.code!, 'recovery')).resolves.toBeTruthy();
	});

	it('schickt nie etwas im Klartext', async () => {
		await eingerichtet();
		expect(server.plan!.data).not.toMatch(/Gehalt|Miete|szenarien/);
	});

	it('öffnet auf demselben Gerät ohne Frage, auf einem anderen mit dem Passwort', async () => {
		const { a, s } = await eingerichtet();
		schliesse(s);
		const wieder = await oeffne(a);
		expect(wieder.gefragt).toEqual([]);
		expect(posten(wieder.sitzung.daten())).toEqual(posten(s.sitzung.daten()));
		const ben = await oeffne(new Geraet(), { user: 'ben', passwoerter: [PW] });
		expect(ben.gefragt).toEqual(['Finanzplan entsperren']);
		expect(posten(ben.sitzung.daten())).toEqual(posten(s.sitzung.daten()));
		await expect(oeffne(new Geraet(), { passwoerter: ['falsch'] })).rejects.toThrow();
	});

	it('stellt einen Plan im alten Format beim Speichern um, und Geräte mit gemerktem Schlüssel öffnen ihn weiter', async () => {
		const salt = newSalt(), key = await deriveKey(PW, salt, 600000);
		server.plan = { id: 'plan', version: 3, data: await encrypt(normalize(beispielDaten()), key, salt, 600000), von: 'anna' };
		const a = new Geraet(), b = new Geraet();
		const s = await oeffne(a, { passwoerter: [PW] }), t = await oeffne(b, { user: 'ben', passwoerter: [PW] });
		schliesse(t);
		vi.stubGlobal('localStorage', a.storage);
		benenne(s, ids(s)[0], 'Gehalt neu');
		await speichere(s);
		expect(JSON.parse(server.plan.data!)).toMatchObject({ v: 2, keys: [{ type: 'password', salt }] });
		const wieder = await oeffne(b, { user: 'ben' });
		expect(wieder.gefragt).toEqual([]);
		expect(posten(wieder.sitzung.daten())).toContain('Gehalt neu');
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
		const { a, s } = await eingerichtet(), b = new Geraet(), ben = await oeffne(b, { user: 'ben', passwoerter: [PW] });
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
		const { a, s } = await eingerichtet(), ben = await oeffne(new Geraet(), { user: 'ben', passwoerter: [PW] });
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
		expect(posten((await oeffne(new Geraet(), { passwoerter: [PW] })).sitzung.daten())).not.toContain('Versehen');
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
		expect(posten((await oeffne(new Geraet(), { passwoerter: [PW] })).sitzung.daten())).not.toContain('Versehen');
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
		expect(posten((await oeffne(new Geraet(), { passwoerter: [PW] })).sitzung.daten())).toContain('Im Zug');
	});

	it('führt Ungespeichertes beim nächsten Öffnen mit dem neueren Stand zusammen', async () => {
		const { a, s } = await eingerichtet(), [erster, zweiter] = ids(s);
		server.stoerung = 'weg';
		benenne(s, erster, 'Offline');
		await s.speicher.flush();
		schliesse(s);
		server.stoerung = null;
		const ben = await oeffne(new Geraet(), { user: 'ben', passwoerter: [PW] });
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

describe('Passwort und Code', () => {
	it('ändert das Passwort: andere Geräte fragen neu, der alte Schlüssel verschwindet erst nach dem Speichern', async () => {
		const { a, s } = await eingerichtet(), alt = [...a.keys.keys()].filter((k) => k.startsWith('sa-key:'));
		schliesse(s);
		const t = await oeffne(a, { passwoerter: [NEU] });
		server.stoerung = 'weg';
		await t.speicher.passwortAendern();
		expect(t.meldungen.at(-1)).toMatch(/^Neues Passwort gesetzt, aber noch nicht gespeichert/);
		expect(a.keys.has(alt[0])).toBe(true);
		schliesse(t);
		// After reloading it still applies and goes out at the first contact
		server.stoerung = null;
		const wieder = await oeffne(a);
		expect(wieder.gefragt).toEqual([]);
		await vi.waitFor(() => expect(a.keys.has(alt[0])).toBe(false));
		await expect(oeffne(new Geraet(), { passwoerter: [PW] })).rejects.toThrow();
		expect((await oeffne(new Geraet(), { passwoerter: [NEU] })).sitzung.daten()).toBeTruthy();
	});

	it('öffnet mit dem Code, verlangt ein neues Passwort und speichert es gleich', async () => {
		const { s } = await eingerichtet();
		const t = await oeffne(new Geraet(), { passwoerter: ['code:' + s.code, NEU] });
		expect(t.gefragt).toEqual(['Finanzplan entsperren', 'Neues Finanzplan-Passwort']);
		expect((await oeffne(new Geraet(), { passwoerter: [NEU] })).sitzung.daten()).toBeTruthy();
	});

	it('leert den Plan nicht, wenn nur ein neuer Zugang gespeichert werden sollte', async () => {
		const a = new Geraet(), leer = await oeffne(a, { passwoerter: [PW] });
		const ben = await oeffne(new Geraet(), { user: 'ben', passwoerter: [PW] });
		ben.sitzung.anlegen(normalize(beispielDaten()));
		await speichere(ben);
		vi.stubGlobal('localStorage', a.storage);
		await leer.speicher.codeErstellen();
		expect(posten(leer.sitzung.daten())).toEqual(posten(ben.sitzung.daten()));
		const env = JSON.parse(server.plan!.data!) as EnvelopeV2;
		const offen = await openSlot(env, leer.code!, 'recovery');
		expect(posten((await decrypt(env, await crypto.subtle.importKey('raw', offen.raw, 'AES-GCM', false, ['decrypt']))) as FinanzDaten)).toEqual(posten(ben.sitzung.daten()));
	});

	it('vergisst beim Sperren Schlüssel und Zwischenstand, aber erst, wenn alles gespeichert ist', async () => {
		const { a, s } = await eingerichtet();
		server.stoerung = 'weg';
		benenne(s, ids(s)[0], 'Offen');
		await s.speicher.geraetSperren();
		expect(s.meldungen.at(-1)).toMatch(/^Es gibt noch ungespeicherte Änderungen/);
		expect(a.keys.size).toBeGreaterThan(0);
		server.stoerung = null;
		await s.speicher.geraetSperren();
		expect(s.neuGeladen).toBe(1);
		expect(a.keys.size).toBe(0);
		expect([...a.lokal.keys()].filter((k) => /daten|meta/.test(k))).toEqual([]);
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
		const neu = await oeffne(a, { passwoerter: [NEU] });
		expect(neu.gefragt).toEqual(['Finanzplan-Passwort festlegen', 'Code', 'Änderungen am bisherigen Plan']);
		expect(neu.dateien).toHaveLength(1);
		expect(neu.sitzung.daten()).toBeNull();
	});
});
