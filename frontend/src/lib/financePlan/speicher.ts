/**
 * Saving and sync of the finance plan, without an interface.
 *
 * - The plan is on Fulmio's server, but only encrypted (envelope.ts). The device derives the key from the
 *   finance plan password. The password itself is stored nowhere and never sent.
 * - Every device remembers the derived key (non-exportable) in IndexedDB. If someone changes the
 *   password, the salt changes, and the other devices ask again.
 * - A plan can belong to several accounts (set up by an admin). Every save names the version it builds
 *   on. If someone was faster, the server answers with 409, and both changes are
 *   merged (merge.ts).
 * - Questions go through `SpeicherFragen` (components/financePlan/dialoge), changes through `PlanZugang` (sitzung.ts).
 */
import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { DEVICE_CACHE_PREFIX, DEVICE_CODE_HINT_PREFIX, DEVICE_META_PREFIX } from '../financePlanDevice';
import { aenderungen, type Aenderung } from './aenderungen';
import { ApiFehler, type Anfrage } from './anfrage';
import { serialize } from './datenFile';
import * as envelope from './envelope';
import type { AnyEnvelope, Envelope, EnvelopeV2, KeySlot, PendingSlot } from './envelope';
import { gleicherInhalt, konfliktSatz, mergePlan, mitSzenario, type MergeErgebnis } from './merge';
import { heuteDatum, normalize, type FinanzDaten } from './model';
import type { SchluesselSpeicher } from './schluesselSpeicher';
import { Stand } from './stand';

const ITER = envelope.KDF_ITER;

/** A paragraph in a dialog */
export interface Absatz {
	text: string;
	klein?: boolean;
}

export interface GeheimnisFrage<T> {
	titel: string;
	text: Absatz[];
	ok: string;
	/** works with the input and throws a message if it doesn't fit; the dialog then stays open */
	pruefen(eingabe: string): Promise<T>;
}
export interface PasswortFrage<T> extends GeheimnisFrage<T> {
	/** set a new password (enter twice), otherwise the existing one */
	neu?: boolean;
	/** can be canceled; otherwise there is no going on without it */
	abbrechen?: boolean;
	/** second way behind a link: the recovery code instead of the password */
	code?: GeheimnisFrage<T> & { link: string };
}
export interface PasswortAntwort<T> {
	wert: T;
	mitCode: boolean;
}

export interface SpeicherFragen {
	/** null: canceled */
	passwort<T>(frage: PasswortFrage<T>): Promise<PasswortAntwort<T> | null>;
	/** Shows a new code. `anlegen` runs once it is written down; if it throws, the dialog stays open */
	code(frage: { code: string; ersetzt: boolean; pflicht: boolean; anlegen(): Promise<void> }): Promise<boolean>;
	bestaetigen(frage: { titel: string; text: string; ok: string; abbrechen?: string; gefahr?: boolean }): Promise<boolean>;
	/** Choose an earlier version; null: canceled */
	version(liste: { wert: string; label: string }[]): Promise<string | null>;
	/** No going on from here: only back to Fulmio or reload */
	gesperrt(grund: { titel: string; text: string; erneut: boolean; extra?: { label: string; fn: () => void } }): void;
	/** Is a dialog or panel open right now? */
	offen(): boolean;
	melde(text: string, aktion?: { label: string; fn: () => void }): void;
	/** Message with what has changed */
	aenderungen(satz: string, liste: Aenderung[], nachsatz?: string): void;
}

export interface PlanZugang {
	daten(): FinanzDaten | null;
	ersetzen(data: FinanzDaten | null): void;
	uebernehmen(next: unknown, base: unknown, remote: unknown): void;
	standEinsetzen(d: FinanzDaten, toast: string): void;
}

export interface SpeicherDeps {
	anfrage: Anfrage;
	userId: string;
	getToken(): string | null;
	/** Checks the session; if it has expired, Fulmio shows the sign-in */
	onSessionExpired(): void;
	neuLaden(): void;
	download(name: string, text: string, type: string): void;
	schluessel: SchluesselSpeicher;
}

interface Mitglied {
	user_id: string;
	username: string;
}
interface PlanAntwort {
	id: string;
	version: number;
	data: string | null;
	members: Mitglied[];
	data_updated_by: string | null;
}
interface VersionEintrag {
	version: number;
	saved_at: string | null;
	saved_by: string | null;
	saved_by_name?: string | null;
	replaced_at: string;
}
interface Antwort {
	id?: string | null;
	version: number;
	plan?: PlanAntwort | null;
	plan_changed?: boolean;
	versions?: VersionEintrag[];
	data: string;
}

/** Local copy on this device, in plain text (signing out deletes it, see clearFinancePlanDevice) */
interface Zwischenstand {
	unsynced: boolean;
	data: FinanzDaten;
	/* With unsaved changes, the state they build on is stored too: that way they can later be
	   merged with what is on the server by then */
	planId?: string | null;
	baseVersion?: number;
	base?: unknown;
	unterwegs?: string[];
}
interface Meta {
	planId: string | null;
	version: number;
	salt: string;
	iter: number;
	/** Key slots (public, the data key in them is wrapped), so that the device can also save without a network */
	keys?: KeySlot[];
}

export interface SpeicherStatus {
	modus: 'laedt' | 'offen' | 'gesperrt';
	gespeichertUm: Date | null;
	speichert: boolean;
	/** changes not saved yet */
	offen: boolean;
	fehler: string | null;
	/** Names of the other members */
	andere: string[];
	hatCode: boolean;
	/** there is a key, saving is possible */
	bereit: boolean;
}

const meldung = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const istSchluessel = (k: unknown): k is CryptoKey => !!k && (k as CryptoKey).type === 'secret';

export type Speicher = ReturnType<typeof createSpeicher>;

export function createSpeicher(deps: SpeicherDeps, plan: PlanZugang, fragen: SpeicherFragen) {
	const { userId } = deps;
	const CACHE_KEY = DEVICE_CACHE_PREFIX + userId;
	const META_KEY = DEVICE_META_PREFIX + userId;
	const CODE_HINWEIS_KEY = DEVICE_CODE_HINT_PREFIX + userId;
	const KEY_PRAEFIX = 'sa-key:' + userId + ':';
	const OFFEN_ID = 'sa-offen:' + userId;

	let modus: SpeicherStatus['modus'] = 'laedt';
	let gespeichertUm: Date | null = null;
	let speichert = false;
	let offen = false;
	let fehler: string | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	/** something else came in during a save */
	let nochmal = false;
	/** The next save keeps the replaced version in any case (restore, import) */
	let checkpoint = false;

	let planId: string | null = null;
	let version = 0;
	/**
	 * The decrypted state of this version, as it is on the server: the common starting point when
	 * merging. null: empty plan, undefined: unknown
	 */
	let base: unknown;
	let mitglieder: Mitglied[] = [];
	/**
	 * Key from the finance plan password, remembered in IndexedDB. For a plan in format v1 it encrypts the
	 * plan, in v2 it only wraps the data key.
	 */
	let key: CryptoKey | null = null;
	let salt = '';
	let iter = ITER;
	/** 1, 2 (envelope.ts) or null as long as nothing is saved */
	let format: 1 | 2 | null = null;
	let dek: CryptoKey | null = null;
	/** The bytes of the data key, only in memory, for wrapping it again */
	let dekRaw: Uint8Array<ArrayBuffer> | null = null;
	let zugaenge: KeySlot[] = [];
	/** new password after opening with the code, not saved yet */
	let zugaengeNeu = false;
	/**
	 * Key slots newly created here (password, code) until a successful save, with their key: if the slots come from
	 * the server after a conflict, these stay and are wrapped again.
	 */
	const neueZugaenge = new Map<KeySlot['type'], PendingSlot>();
	/** Salts of replaced passwords: their remembered keys are only removed once the new one is saved */
	let altSalz: string[] = [];
	/**
	 * Identifiers (iv) of the envelopes sent out since the last confirmed save. If the connection breaks
	 * after saving, one of them is on the server without this device knowing.
	 */
	let unterwegs: string[] = [];
	let fragtNach = false;

	const hatCode = (): boolean => format === 2 && zugaenge.some((k) => k.type === 'recovery');
	const andere = (): string[] => mitglieder.filter((x) => x.user_id !== userId).map((x) => x.username);
	const kannSpeichern = (): boolean => modus === 'offen' && !!key;
	const status = new Stand<SpeicherStatus>(() => ({ modus: 'laedt', gespeichertUm: null, speichert: false, offen: false, fehler: null, andere: [], hatCode: false, bereit: false }));
	/** After every change here: what the header and the save dialog show */
	function zeigen(): void {
		const namen = andere();
		status.update({
			modus,
			gespeichertUm,
			speichert,
			offen,
			fehler,
			andere: namen.join('\n') === status.state.andere.join('\n') ? status.state.andere : namen,
			hatCode: hatCode(),
			bereit: kannSpeichern(),
		});
	}

	/* ───────── Local copy on the device ───────── */

	const lies = <T>(k: string): T | null => {
		try {
			return JSON.parse(localStorage.getItem(k) || 'null') as T | null;
		} catch {
			return null;
		}
	};
	const schreibe = (k: string, wert: unknown): void => {
		try {
			localStorage.setItem(k, JSON.stringify(wert));
		} catch {
			// full or blocked
		}
	};
	const vergiss = (k: string): void => {
		try {
			localStorage.removeItem(k);
		} catch {
			// blocked
		}
	};
	function zwischenspeichern(data: FinanzDaten, unsynced: boolean): void {
		const v: Zwischenstand = { unsynced, data };
		if (unsynced) Object.assign(v, { planId, baseVersion: version }, base !== undefined && { base }, unterwegs.length && { unterwegs });
		schreibe(CACHE_KEY, v);
	}
	const metaSchreiben = (): void => schreibe(META_KEY, { planId, version, salt, iter, keys: format === 2 ? zugaenge : [] } satisfies Meta);

	/* ───────── Server ───────── */

	const api = (path: string, opts?: { method?: string; body?: string }) => deps.anfrage<Antwort>(path, opts);
	const planHolen = async (): Promise<PlanAntwort | null> => (await api('/finance-plan')).body.plan ?? null;

	/* ───────── Keys and key slots ───────── */

	/** Plan in format v1 (or none yet): the key from the password encrypts it itself */
	function nimmV1(k: CryptoKey, env: { salt: string; iter?: number; ct?: string }): void {
		if (!neueZugaenge.has('password')) {
			// A new password that is not saved yet stays
			key = k;
			salt = env.salt;
			iter = env.iter || ITER;
		}
		format = env.salt && env.ct ? 1 : null;
		dek = null;
		dekRaw = null;
		zugaenge = [];
	}
	/** Plan in format v2: take over data key and key slots, `kek` is the key of the password slot */
	async function nimmV2(keys: KeySlot[], raw: Uint8Array<ArrayBuffer>, kek: CryptoKey | null, slot: KeySlot | null): Promise<void> {
		dekRaw = raw;
		dek = await envelope.importDataKey(raw);
		format = 2;
		zugaenge = await mitEigenen(keys);
		if (kek && slot && !neueZugaenge.has('password')) {
			key = kek;
			salt = slot.salt;
			iter = slot.iter;
		}
	}
	/** Key slots from the server, plus the ones newly created here that are not saved yet */
	const mitEigenen = async (keys: KeySlot[]): Promise<KeySlot[]> => (neueZugaenge.size && dekRaw ? envelope.applyPendingSlots(keys, dekRaw, neueZugaenge) : keys);

	/**
	 * Makes sure there is a data key. A plan in v1 (or a new one) gets one here and is switched to v2 with it on
	 * saving: wrapped with the key from the password, with its salt. Every device that knows it
	 * then still opens the plan without new input.
	 */
	async function datenschluessel(): Promise<{ dek: CryptoKey; raw: Uint8Array<ArrayBuffer> }> {
		if (!dek || !dekRaw) {
			if (!key) throw new Error(t`Der Finanzplan braucht das Passwort neu. Lade die Seite neu.`);
			if (format === 2) {
				// Switched over, but the data key is missing here (started without a network): key slots from the server
				const p = await planHolen(), env = p?.data ? (JSON.parse(p.data) as AnyEnvelope) : null;
				const slot = env?.v === 2 ? env.keys.find((k) => k.type === 'password' && k.salt === salt) : undefined;
				if (env?.v !== 2 || !slot) throw new Error(t`Der Finanzplan braucht das Passwort neu. Lade die Seite neu.`);
				await nimmV2(env.keys, await envelope.unwrapSlot(slot, key), key, slot);
			} else {
				const neu = await envelope.newDataKey();
				dekRaw = neu.raw;
				dek = neu.key;
				format = 2;
				zugaenge = await mitEigenen([await envelope.wrapSlot(neu.raw, key, 'password', salt, iter)]);
			}
		}
		return { dek: dek!, raw: dekRaw! };
	}

	/*
	 * Key slots created here and replaced passwords survive a reload: if saving fails and the
	 * page is closed, a written-down code or a new password would otherwise be silently lost, and the old password
	 * would still apply. Only for a plan that has already been saved.
	 */
	async function zugaengeMerken(): Promise<void> {
		try {
			if (!neueZugaenge.size && !altSalz.length) await deps.schluessel.del(OFFEN_ID);
			else await deps.schluessel.set(OFFEN_ID, { planId, offen: [...neueZugaenge.entries()], altSalz: [...altSalz] });
		} catch {
			// private window: only applies until closing
		}
	}
	async function zugaengeLaden(fuer: string | null): Promise<void> {
		try {
			if (!fuer) {
				await deps.schluessel.del(OFFEN_ID);
				return;
			}
			const v = (await deps.schluessel.get(OFFEN_ID)) as { planId: string; offen: [KeySlot['type'], PendingSlot][]; altSalz?: string[] } | undefined;
			if (!v || v.planId !== fuer || !Array.isArray(v.offen)) return;
			for (const [typ, z] of v.offen) if (!neueZugaenge.has(typ) && istSchluessel(z?.kek)) neueZugaenge.set(typ, z);
			altSalz = [...new Set([...altSalz, ...(v.altSalz ?? [])])];
			const pw = neueZugaenge.get('password');
			if (pw) {
				key = pw.kek;
				salt = pw.salt;
				iter = pw.iter;
			}
		} catch {
			// nothing remembered
		}
	}
	async function schluesselMerken(k: CryptoKey, s: string): Promise<void> {
		try {
			await deps.schluessel.set(KEY_PRAEFIX + s, k);
		} catch {
			// private window: the key only applies until closing
		}
	}
	/** The key for a salt: that of this session or a remembered one */
	async function schluesselZu(s: string): Promise<CryptoKey | null> {
		if (key && s === salt) return key;
		return gemerkterSchluessel(s);
	}
	async function gemerkterSchluessel(s: string): Promise<CryptoKey | null> {
		try {
			const k = await deps.schluessel.get(KEY_PRAEFIX + s);
			return istSchluessel(k) ? k : null;
		} catch {
			return null;
		}
	}

	/* ───────── Opening ───────── */

	const entsperrText = (why: string): Absatz[] => [
		{ text: (why ? why + ' ' : '') + t`Euer Plan ist verschlüsselt. Gib das Finanzplan-Passwort ein, das beim Einrichten festgelegt wurde. Dieses Gerät fragt danach nicht mehr.` },
	];

	/**
	 * Decrypts an envelope: with the data key of this session or a remembered key, otherwise the dialog
	 * asks for the password (in v2 with a code slot also for the code).
	 */
	async function entsperren(text: string, why = ''): Promise<unknown> {
		const env = JSON.parse(text) as AnyEnvelope;
		return env.v === 2 ? entsperrenV2(env, why) : entsperrenV1(env, why);
	}
	async function entsperrenV1(env: Envelope, why: string): Promise<unknown> {
		const gemerkt = await schluesselZu(env.salt);
		if (gemerkt) {
			try {
				const d = await envelope.decrypt(env, gemerkt);
				nimmV1(gemerkt, env);
				return d;
			} catch {
				// no longer fits, ask again
			}
		}
		const antwort = await fragen.passwort({
			titel: t`Finanzplan entsperren`,
			text: entsperrText(why),
			ok: t`Entsperren`,
			async pruefen(pass) {
				const k = await envelope.deriveKey(pass, env.salt, env.iter), d = await envelope.tryKey(env, k);
				await schluesselMerken(k, env.salt);
				nimmV1(k, env);
				return d;
			},
		});
		return antwort?.wert ?? null;
	}
	/** Opens v2 with the unwrapped data key and takes it over (throws if it doesn't fit) */
	async function oeffneV2(env: EnvelopeV2, raw: Uint8Array<ArrayBuffer>, kek: CryptoKey | null, slot: KeySlot | null): Promise<unknown> {
		const d = await envelope.decrypt(env, await envelope.importDataKey(raw));
		await nimmV2(env.keys, raw, kek, slot);
		return d;
	}
	async function entsperrenV2(env: EnvelopeV2, why: string): Promise<unknown> {
		// Same data key as in this session (only saved again, maybe with a new password)
		if (dek) {
			const d = await envelope.decrypt(env, dek).catch(() => undefined);
			if (d !== undefined) {
				zugaenge = await mitEigenen(env.keys);
				format = 2;
				return d;
			}
		}
		for (const slot of env.keys.filter((k) => k.type === 'password')) {
			const kek = await schluesselZu(slot.salt);
			if (!kek) continue;
			try {
				return await oeffneV2(env, await envelope.unwrapSlot(slot, kek), kek, slot);
			} catch {
				// no longer fits
			}
		}
		const antwort = await fragen.passwort<unknown>({
			titel: t`Finanzplan entsperren`,
			text: entsperrText(why),
			ok: t`Entsperren`,
			async pruefen(pass) {
				const o = await envelope.openSlot(env, pass, 'password');
				await schluesselMerken(o.kek, o.slot.salt);
				return oeffneV2(env, o.raw, o.kek, o.slot);
			},
			...(env.keys.some((k) => k.type === 'recovery') && {
				code: {
					link: t`Passwort vergessen? Mit dem Wiederherstellungscode öffnen`,
					titel: t`Mit Wiederherstellungscode öffnen`,
					text: [{ text: t`Gib den Wiederherstellungscode ein, den ihr beim Einrichten notiert habt (PLAN-…). Danach legst du ein neues Finanzplan-Passwort fest.` }],
					ok: t`Öffnen`,
					async pruefen(code: string) {
						return oeffneV2(env, (await envelope.openSlot(env, code, 'recovery')).raw, null, null);
					},
				},
			}),
		});
		if (!antwort?.mitCode) return antwort?.wert ?? null;
		// Opened with the code: the password slot is replaced, the code stays valid
		await neuesPasswort({
			titel: t`Neues Finanzplan-Passwort`,
			text: [{ text: t`Der Plan ist offen. Leg jetzt ein neues Finanzplan-Passwort fest. Wer den Plan mit dir teilt, braucht danach dieses Passwort.` }],
			abbrechen: false,
		});
		zugaengeNeu = true;
		return antwort.wert;
	}

	/**
	 * New password for the data key: replaces the password slot, code and data key stay. Whoever calls this
	 * has to save. Result false if canceled.
	 */
	async function neuesPasswort(frage: { titel: string; text: Absatz[]; abbrechen: boolean }): Promise<boolean> {
		const antwort = await fragen.passwort({
			...frage,
			ok: t`Festlegen`,
			neu: true,
			async pruefen(pass) {
				const s = envelope.newSalt();
				return { salt: s, key: await envelope.deriveKey(pass, s, ITER) };
			},
		});
		if (!antwort) return false;
		const neu = antwort.wert, { raw } = await datenschluessel();
		const slot = await envelope.wrapSlot(raw, neu.key, 'password', neu.salt, ITER);
		const alt = salt, ersetzt = zugaenge.filter((k) => k.type === 'password').map((k) => k.salt);
		zugaenge = [slot, ...zugaenge.filter((k) => k.type !== 'password')];
		neueZugaenge.set('password', { kek: neu.key, salt: neu.salt, iter: ITER, ersetzt });
		key = neu.key;
		salt = neu.salt;
		iter = ITER;
		await schluesselMerken(neu.key, neu.salt);
		if (alt && alt !== neu.salt) altSalz.push(alt); // deleted once the new one is saved
		metaSchreiben();
		await zugaengeMerken();
		return true;
	}

	async function einrichten(): Promise<void> {
		await fragen.passwort({
			titel: t`Finanzplan-Passwort festlegen`,
			text: [
				{ text: t`Dein Plan wird auf diesem Gerät verschlüsselt, bevor er in Fulmio gespeichert wird. Lesen kann ihn nur, wer dieses Passwort kennt, auch kein Admin. Wer den Plan mit dir teilt, braucht dasselbe Passwort.` },
				{ text: t`Gleich danach bekommst du einen Wiederherstellungscode für den Fall, dass das Passwort verloren geht.`, klein: true },
			],
			ok: t`Festlegen`,
			neu: true,
			async pruefen(pass) {
				const s = envelope.newSalt(), k = await envelope.deriveKey(pass, s, ITER);
				await schluesselMerken(k, s);
				nimmV1(k, { salt: s, iter: ITER });
			},
		});
		await codeAnlegen(true);
	}

	/**
	 * Create or replace the recovery code: the slot only comes into being once the code is written down. `pflicht`:
	 * without cancel (during setup). Whoever calls this has to save.
	 */
	function codeAnlegen(pflicht: boolean): Promise<boolean> {
		const code = envelope.newFinanceCode();
		return fragen.code({
			code,
			ersetzt: hatCode(),
			pflicht,
			async anlegen() {
				const { raw } = await datenschluessel(), s = envelope.newSalt();
				const kek = await envelope.deriveKey(envelope.normalizeFinanceCode(code)!, s, ITER);
				const slot = await envelope.wrapSlot(raw, kek, 'recovery', s, ITER);
				const ersetzt = zugaenge.filter((k) => k.type === 'recovery').map((k) => k.salt);
				zugaenge = [...zugaenge.filter((k) => k.type !== 'recovery'), slot];
				neueZugaenge.set('recovery', { kek, salt: s, iter: ITER, ersetzt });
				metaSchreiben();
				await zugaengeMerken();
			},
		});
	}

	/* ───────── What the save dialog triggers ───────── */

	/**
	 * Saves the plan with the new key slots and waits until that has really gone through: if a save is running,
	 * `flush` returns immediately, and the message "gespeichert" would come too early.
	 */
	async function zugaengeSpeichern(): Promise<void> {
		if (!plan.daten()) {
			try {
				await sichern(null);
			} catch (e) {
				fehler = meldung(e);
			}
			zeigen();
			return;
		}
		fehler = null;
		offen = true;
		// at most about 30 seconds
		for (let i = 0; i < 200; i++) {
			if (speichert) await warte(150);
			else if (!offen || fehler || !kannSpeichern()) break;
			else await flush();
		}
		zeigen();
	}
	const nichtGespeichert = (): string => fehler ?? t`Fulmio ist gerade nicht erreichbar. Der Finanzplan versucht es weiter, solange er offen ist.`;

	async function codeErstellen(): Promise<void> {
		const ersetzt = hatCode();
		if (!(await codeAnlegen(false))) return;
		await zugaengeSpeichern();
		fragen.melde(
			neueZugaenge.has('recovery')
				? t`Code angelegt, aber noch nicht gespeichert: ${nichtGespeichert()}`
				: ersetzt
					? t`Neuer Wiederherstellungscode gespeichert. Der bisherige öffnet den Plan nicht mehr direkt.`
					: t`Wiederherstellungscode gespeichert.`
		);
	}
	async function passwortAendern(): Promise<void> {
		const namen = andere().join(', ');
		const satz = namen ? t`Deine anderen Geräte und ${namen} fragen beim nächsten Öffnen nach dem neuen Passwort.` : t`Deine anderen Geräte fragen beim nächsten Öffnen nach dem neuen Passwort.`;
		const ok = await neuesPasswort({
			titel: t`Finanzplan-Passwort ändern`,
			text: [
				{ text: hatCode() ? `${satz} ${t`Der Wiederherstellungscode bleibt gültig.`}` : satz },
				{ text: t`Frühere Stände lassen sich weiter zurückholen, auch die aus der Zeit vor dem neuen Passwort.`, klein: true },
			],
			abbrechen: true,
		});
		if (!ok) return;
		await zugaengeSpeichern();
		fragen.melde(neueZugaenge.has('password') ? t`Neues Passwort gesetzt, aber noch nicht gespeichert: ${nichtGespeichert()}` : t`Finanzplan-Passwort geändert.`);
	}
	/** This device forgets keys and local copy */
	async function geraetSperren(): Promise<void> {
		const ok = await fragen.bestaetigen({
			titel: t`Auf diesem Gerät sperren?`,
			text: t`Dieses Gerät vergisst den Schlüssel und den zwischengespeicherten Stand. Beim nächsten Öffnen fragt der Finanzplan wieder nach dem Passwort. In Fulmio bleibt alles erhalten.`,
			ok: t`Sperren`,
		});
		if (!ok) return;
		// First finish saving (also wait for a running save), otherwise changes would be lost
		const fertig = () => !offen && !speichert && !neueZugaenge.size;
		if (!fertig()) await zugaengeSpeichern();
		if (!fertig()) {
			fragen.melde(t`Es gibt noch ungespeicherte Änderungen. Sperren geht erst, wenn Fulmio wieder erreichbar ist.`);
			return;
		}
		// All remembered keys of this account, including those of earlier passwords
		try {
			for (const k of await deps.schluessel.keys()) if (typeof k === 'string' && k.startsWith(KEY_PRAEFIX)) await deps.schluessel.del(k);
			await deps.schluessel.del(OFFEN_ID);
		} catch {
			for (const s of [salt, ...altSalz]) await deps.schluessel.del(KEY_PRAEFIX + s).catch(() => {});
		}
		vergiss(CACHE_KEY);
		vergiss(META_KEY);
		deps.neuLaden();
	}
	/** Empties the plan. The replaced version stays among the earlier ones */
	async function zuruecksetzen(): Promise<void> {
		const namen = andere().join(', ');
		const was = namen ? t`Alle Szenarien, Posten, Zieletappen und Ist-Stände werden gelöscht, auch für ${namen}.` : t`Alle Szenarien, Posten, Zieletappen und Ist-Stände werden gelöscht.`;
		const ok = await fragen.bestaetigen({
			titel: t`Wirklich alles zurücksetzen?`,
			text: `${was} ${t`Der jetzige Stand bleibt 30 Tage lang unter „Früheren Stand zurückholen“.`}`,
			ok: t`Alles löschen`,
			gefahr: true,
		});
		if (!ok) return;
		plan.ersetzen(null);
		vergiss(CACHE_KEY);
		try {
			await sichern(null, 0, true);
		} catch (e) {
			fragen.melde(t`Der Plan in Fulmio konnte nicht geleert werden: ${meldung(e)}`);
		}
		offen = false;
		zeigen();
		fragen.melde(t`Alles zurückgesetzt.`);
	}

	/**
	 * How an earlier version is named in the list: "Di., 16. Dez. 2026, 14:32 · Ben". The daily backups from before
	 * December 2026 only know the day on which they were replaced.
	 */
	function versionLabel(v: VersionEintrag): string {
		const text = (s: string, o: Intl.DateTimeFormatOptions) => new Date(s).toLocaleString(locale, o);
		if (!v.saved_at) return t`Stand vor dem ${text(v.replaced_at, { day: 'numeric', month: 'long', year: 'numeric' })}`;
		const wann = text(v.saved_at, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
		return andere().length ? `${wann} · ${v.saved_by === userId ? t`du` : v.saved_by_name || t`jemand`}` : wann;
	}
	/**
	 * Restore an earlier version: the server keeps the version from before every session and before every change by
	 * another account (30 days, at most 100). What restoring replaces is added itself.
	 */
	async function zurueckholen(): Promise<void> {
		let liste: VersionEintrag[];
		try {
			liste = (await api('/finance-plan/versions')).body.versions ?? [];
		} catch (e) {
			fragen.melde(t`Die früheren Stände konnten nicht geladen werden: ${meldung(e)}`);
			return;
		}
		if (!liste.length) {
			fragen.melde(t`Noch kein früherer Stand da. Er entsteht mit der nächsten Änderung.`);
			return;
		}
		const wahl = await fragen.version(liste.map((v) => ({ wert: String(v.version), label: versionLabel(v) })));
		const v = liste.find((x) => String(x.version) === wahl);
		if (!v) return;
		try {
			const env = JSON.parse((await api('/finance-plan/versions/' + v.version)).body.data) as AnyEnvelope;
			const offenGelegt = await oeffneFrueheren(env);
			if (!offenGelegt) return; // canceled
			if (!offenGelegt.d) {
				fragen.melde(t`Dieser Stand ist leer.`);
				return;
			}
			einsetzen(mitSzenario(normalize(offenGelegt.d), plan.daten()?.aktivesSzenario), t`Früheren Stand zurückgeholt (${versionLabel(v)}).`);
		} catch (e) {
			fragen.melde(t`Der frühere Stand konnte nicht geöffnet werden: ${meldung(e)}`);
		}
	}
	/** Another state instead of the current one (restored, imported): the server keeps the current one */
	function einsetzen(d: FinanzDaten, toast: string): void {
		checkpoint = true;
		plan.standEinsetzen(d, toast);
	}
	/**
	 * Opens an earlier version without changing this session's keys. v2 mostly with the data key (it
	 * stays the same across password changes and new codes), otherwise with a remembered key, otherwise the dialog asks
	 * for the password or code of that time. null: canceled.
	 */
	async function oeffneFrueheren(env: AnyEnvelope): Promise<{ d: unknown } | null> {
		if (env.v !== 2) {
			const k = await schluesselZu(env.salt);
			if (k) {
				try {
					return { d: await envelope.tryKey(env, k) };
				} catch {
					// different password
				}
			}
			const antwort = await fragen.passwort({
				titel: t`Früheres Finanzplan-Passwort`,
				text: [{ text: t`Dieser Stand stammt von vor einer Passwortänderung. Gib das Passwort ein, das damals galt.` }],
				ok: t`Öffnen`,
				abbrechen: true,
				pruefen: async (pass) => ({ d: await envelope.tryKey(env, await envelope.deriveKey(pass, env.salt, env.iter)) }),
			});
			return antwort?.wert ?? null;
		}
		const mit = async (raw: Uint8Array<ArrayBuffer>) => ({ d: await envelope.decrypt(env, await envelope.importDataKey(raw)) });
		if (dek) {
			try {
				return { d: await envelope.decrypt(env, dek) };
			} catch {
				// different data key
			}
		}
		for (const slot of env.keys.filter((k) => k.type === 'password')) {
			const kek = await schluesselZu(slot.salt);
			if (!kek) continue;
			try {
				return await mit(await envelope.unwrapSlot(slot, kek));
			} catch {
				// doesn't fit
			}
		}
		const antwort = await fragen.passwort({
			titel: t`Früheres Finanzplan-Passwort`,
			text: [{ text: t`Dieser Stand ist anders verschlüsselt als der jetzige. Gib das Passwort ein, das damals galt.` }],
			ok: t`Öffnen`,
			abbrechen: true,
			pruefen: async (pass) => mit((await envelope.openSlot(env, pass, 'password')).raw),
			...(env.keys.some((k) => k.type === 'recovery') && {
				code: {
					link: t`Mit dem damaligen Wiederherstellungscode öffnen`,
					titel: t`Früheren Stand mit Code öffnen`,
					text: [{ text: t`Gib den Wiederherstellungscode ein, der damals galt.` }],
					ok: t`Öffnen`,
					pruefen: async (code: string) => mit((await envelope.openSlot(env, code, 'recovery')).raw),
				},
			}),
		});
		return antwort?.wert ?? null;
	}

	/* ───────── Loading ───────── */

	/** Who saved last: another member, or null for yourself on another device. `sonst`: if nobody knows */
	const wer = (id: string | null, sonst = t({ message: 'Jemand', context: 'in a sentence' })): string | null =>
		id && id === userId ? null : (mitglieder.find((x) => x.user_id === id)?.username ?? sonst);

	function sperren(grund: Parameters<SpeicherFragen['gesperrt']>[0]): void {
		modus = 'gesperrt';
		zeigen();
		fragen.gesperrt(grund);
	}
	/**
	 * Reopen without saving or asking when leaving: after a switch to another
	 * plan. The start then asks for its password or has one set.
	 */
	function neuOeffnen(): void {
		modus = 'gesperrt';
		zeigen();
		deps.neuLaden();
	}

	const alsDatei = (d: FinanzDaten): void => deps.download(t`finanzplan-nicht-gespeichert-${heuteDatum()}.js`, serialize(d), 'text/javascript');
	/** Unsaved changes that no longer fit into any plan: saving is no longer possible, keeping them as a file is */
	async function verwaist(d: FinanzDaten, titel: string, text: string): Promise<void> {
		if (await fragen.bestaetigen({ titel, text, ok: t`Als Datei sichern`, abbrechen: t`Verwerfen` })) alsDatei(d);
	}
	const ANDERER_PLAN =
		t`Du gehörst inzwischen zu einem anderen Finanzplan oder zu keinem mehr. Deine letzten Änderungen am bisherigen Plan ließen sich deshalb nicht mehr speichern. Als Datei kannst du sie aufheben und später über „Daten importieren“ einlesen. Die Datei ist nicht verschlüsselt.`;
	const NICHT_ZUSAMMEN =
		t`Deine ungespeicherten Änderungen von diesem Gerät ließen sich nicht mit dem Stand in Fulmio zusammenführen. Als Datei kannst du sie aufheben und über „Daten importieren“ vergleichen oder übernehmen. Die Datei ist nicht verschlüsselt.`;

	/** Opens the plan: from the server, without a network from the device. After that it is in the session */
	async function start(): Promise<void> {
		modus = 'gesperrt';
		if (!deps.getToken() || !userId) {
			deps.onSessionExpired();
			return;
		}
		const cache = lies<Zwischenstand>(CACHE_KEY), meta = lies<Meta>(META_KEY);
		let p: PlanAntwort | null;
		try {
			p = await planHolen();
		} catch (e) {
			const code = e instanceof ApiFehler ? e.status : 0;
			if (code === 401) return; // The sign-in is coming anyway
			if (code === 403) sperren({ titel: t`Nicht freigeschaltet`, text: meldung(e), erneut: false });
			else if (!(await ohneNetz(cache, meta))) sperren({ titel: t`Keine Verbindung`, text: t`Fulmio ist gerade nicht erreichbar. Prüfe die Internetverbindung und versuche es noch einmal.`, erneut: true });
			else codeHinweis();
			return;
		}
		planId = p?.id ?? null;
		await zugaengeLaden(p?.data ? planId : null); // without a saved version it is set up anew
		version = p?.version ?? 0;
		mitglieder = p?.members ?? [];
		let data: unknown = null;
		if (p?.data) data = await entsperren(p.data);
		else await einrichten();
		base = data;

		// Unsaved changes of this device on the same plan: merge them with what is on the
		// server by now. If nobody changed anything there, it is the state from here
		let nachgeholt: MergeErgebnis | null = null;
		let uebrig: { d: FinanzDaten; titel: string; text: string } | null = null;
		const cachePlan = cache?.planId !== undefined ? cache.planId : (meta?.planId ?? null);
		if (cache?.data && cache.unsynced) {
			if (!cachePlan || cachePlan === planId) {
				try {
					// If a save by this device is there whose response got lost, the changes build on it
					const m = mergePlan(envelope.eigeneSpeicherung(p?.data, cache.unterwegs) ? data : cache.base, cache.data, data);
					if (m.data && !gleicherInhalt(m.data, data)) {
						data = m.data;
						nachgeholt = m;
					}
				} catch {
					// The server's state applies, the changes from here are available as a file
					uebrig = { d: cache.data, titel: t`Ungespeicherte Änderungen`, text: NICHT_ZUSAMMEN };
				}
			} else uebrig = { d: cache.data, titel: t`Änderungen am bisherigen Plan`, text: ANDERER_PLAN };
		}
		// The scenario this device showed last
		if (!nachgeholt && data && cache?.data) data = mitSzenario(data, cache.data.aktivesSzenario);

		let hinweis: { satz: string; liste: Aenderung[]; nachsatz?: string } | null = null;
		// What was added since it was last opened: the local copy is the state of the version the device knew last
		if (!nachgeholt && data && cache?.data && !cache.unsynced && cachePlan === planId && meta && Number(meta.version) < version) {
			const who = wer(p!.data_updated_by), liste = aenderungen(cache.data, data);
			if (liste.length) hinweis = { satz: who ? t`Neu seit dem letzten Öffnen, zuletzt gespeichert von ${who}` : t`Neu seit dem letzten Öffnen`, liste };
		}
		let daten: FinanzDaten | null = null;
		try {
			daten = data ? normalize(data) : null;
		} catch (e) {
			fragen.melde(t`Der Plan konnte nicht gelesen werden: ${meldung(e)}`);
		}
		modus = 'offen';
		offen = !!(nachgeholt && daten);
		metaSchreiben();
		plan.ersetzen(daten);
		zeigen();
		if (daten && nachgeholt) {
			const who = nachgeholt.fremd && p ? wer(p.data_updated_by) : null;
			const liste = nachgeholt.fremd ? aenderungen(cache!.base, base) : [];
			hinweis = { satz: nachgeholtSatz(nachgeholt.fremd, who, liste.length > 0), liste, nachsatz: konfliktSatz(nachgeholt.konflikte) };
			await flush();
		} else if (daten) zwischenspeichern(daten, false);
		else {
			vergiss(CACHE_KEY);
			// Write down a new password right away (an empty, encrypted state): whoever shares the plan and opens it
			// now is asked for this password instead of setting their own
			if (!p?.data || zugaengeNeu || neueZugaenge.size) {
				zugaengeNeu = false;
				try {
					await sichern(null);
				} catch (e) {
					fehler = meldung(e);
				}
				zeigen();
			}
		}
		// Opened with the code and set a new password, or key slots from before the reload not saved yet
		if ((zugaengeNeu || neueZugaenge.size) && plan.daten()) {
			zugaengeNeu = false;
			offen = true;
			await flush();
		}
		if (hinweis) fragen.aenderungen(hinweis.satz, hinweis.liste, hinweis.nachsatz);
		else codeHinweis();
		if (uebrig) await verwaist(uebrig.d, uebrig.titel, uebrig.text);
	}
	/** Unsaved changes are back. `fremd`: something was new on the server too, by `who` (null: another device), `mitListe`: the sentence leads over to what */
	function nachgeholtSatz(fremd: boolean, who: string | null, mitListe: boolean): string {
		if (!fremd) return t`Ungesicherte Änderungen von diesem Gerät wiederhergestellt`;
		if (mitListe) {
			return who
				? t`Ungesicherte Änderungen von diesem Gerät wiederhergestellt und mit dem neueren Stand zusammengeführt. Neu von ${who}`
				: t`Ungesicherte Änderungen von diesem Gerät wiederhergestellt und mit dem neueren Stand zusammengeführt. Neu vom anderen Gerät`;
		}
		return who
			? t`Ungesicherte Änderungen von diesem Gerät wiederhergestellt und mit dem neueren Stand von ${who} zusammengeführt`
			: t`Ungesicherte Änderungen von diesem Gerät wiederhergestellt und mit dem neueren Stand zusammengeführt`;
	}
	/** No connection: keep working with the state on this device, if there is one */
	async function ohneNetz(cache: Zwischenstand | null, meta: Meta | null): Promise<boolean> {
		const k = meta?.salt ? await gemerkterSchluessel(meta.salt) : null;
		if (!cache?.data || !k || !meta) return false;
		planId = meta.planId;
		version = meta.version;
		await zugaengeLaden(planId);
		// Unsaved changes build on the state that is remembered with them
		if (!cache.unsynced) base = cache.data;
		else {
			base = cache.base;
			if (Number.isInteger(cache.baseVersion)) version = cache.baseVersion!;
			if (Array.isArray(cache.unterwegs)) unterwegs = cache.unterwegs;
		}
		nimmV1(k, meta);
		format = 1;
		// Plan in format v2: data key from the remembered key slots, otherwise saving fetches it
		if (meta.keys?.length) {
			format = 2;
			zugaenge = meta.keys;
			const slot = meta.keys.find((x) => x.type === 'password' && x.salt === meta.salt);
			if (slot) {
				try {
					await nimmV2(meta.keys, await envelope.unwrapSlot(slot, k), k, slot);
				} catch {
					// datenschluessel() fetches it
				}
			}
		}
		modus = 'offen';
		offen = cache.unsynced;
		fehler = t`Keine Verbindung zu Fulmio.`;
		plan.ersetzen(normalize(cache.data));
		zeigen();
		return true;
	}
	/** Once per device and plan: note that a recovery code is missing */
	function codeHinweis(): void {
		if (!plan.daten() || hatCode() || modus !== 'offen') return;
		try {
			if (localStorage.getItem(CODE_HINWEIS_KEY) === planId) return;
			localStorage.setItem(CODE_HINWEIS_KEY, planId || '');
		} catch {
			return;
		}
		fragen.melde(t`Neu: Mit einem Wiederherstellungscode öffnet ihr den Plan auch ohne Passwort. Ohne ihn ist er verloren, wenn das Passwort vergessen ist.`, {
			label: t`Jetzt anlegen`,
			fn: () => void codeErstellen(),
		});
	}

	/* ───────── Saving ───────── */

	/** Something was changed: remember it and save right away */
	function planen(delay = 450): void {
		const d = plan.daten();
		if (!d) return;
		offen = true;
		zwischenspeichern(d, true);
		clearTimeout(timer);
		if (kannSpeichern()) timer = setTimeout(() => void flush(), delay);
		zeigen();
	}
	/** Only the scenario selection has changed */
	function merken(): void {
		const d = plan.daten();
		if (d) zwischenspeichern(d, offen || speichert);
	}

	async function flush(): Promise<void> {
		clearTimeout(timer);
		if (!plan.daten() || !kannSpeichern()) return;
		if (speichert) {
			nochmal = true;
			return;
		}
		speichert = true;
		offen = false;
		nochmal = false;
		zeigen();
		const aufheben = checkpoint;
		checkpoint = false;
		try {
			await sichern(plan.daten(), 0, aufheben);
			fehler = null;
			gespeichertUm = new Date();
			// What was changed since then now builds on the saved state
			const d = plan.daten();
			if (d) zwischenspeichern(d, offen);
		} catch (e) {
			offen = true;
			checkpoint ||= aufheben;
			const d = plan.daten();
			if (d) zwischenspeichern(d, true);
			fehler = e instanceof TypeError ? t`Keine Verbindung zu Fulmio.` : meldung(e);
		}
		speichert = false;
		zeigen();
		if (nochmal || (offen && !fehler)) {
			nochmal = false;
			setTimeout(() => void flush(), 300);
		}
	}

	/**
	 * Saves a state (null empties the plan). If someone else was faster (409), both changes are
	 * merged, measured against the last common state `base`, and the result is saved. Only where both
	 * changed the same field does the input from this device win.
	 */
	async function sichern(data: FinanzDaten | null, versuch = 0, aufheben = false): Promise<void> {
		const mitgeschickt = new Map(neueZugaenge);
		const { dek: schluessel } = await datenschluessel();
		const env = await envelope.encryptV2(data, schluessel, zugaenge);
		unterwegs = [...unterwegs, envelope.umschlagId(env)].slice(-20);
		// With the identifier, in case the page is closed before the response arrives
		const vorAntwort = plan.daten();
		if (vorAntwort) zwischenspeichern(vorAntwort, true);
		// plan_id: the server only saves into this plan. checkpoint: it keeps the replaced version in any case
		const { status: code, body } = await api('/finance-plan', { method: 'PUT', body: JSON.stringify({ data: env, base_version: version, plan_id: planId, checkpoint: aufheben }) });
		if (code === 409 && body.plan_changed) andererPlan(body);
		if (code !== 409) {
			version = body.version;
			if (body.id) planId = body.id;
			base = data;
			unterwegs = [];
			for (const [typ, z] of mitgeschickt) if (neueZugaenge.get(typ) === z) neueZugaenge.delete(typ);
			if (!neueZugaenge.has('password')) {
				for (const s of altSalz) deps.schluessel.del(KEY_PRAEFIX + s).catch(() => {});
				altSalz = [];
			}
			metaSchreiben();
			if (mitgeschickt.size) await zugaengeMerken();
			return;
		}
		if (versuch >= 2) throw new Error(t`Der Plan wird gerade gleichzeitig woanders geändert. Lade die Seite neu.`);
		const p = await planHolen();
		if (!p) throw new Error(t`Dein Finanzplan wurde nicht gefunden. Lade die Seite neu.`);
		const remote = p.data ? await entsperren(p.data, t`Das Finanzplan-Passwort wurde geändert.`) : null;
		// The state on the other side is from here, only the response got lost: then everything further builds on it.
		// Measured against the older state, a change taken back since then would silently come back
		const gemeinsam = envelope.eigeneSpeicherung(p.data, unterwegs) ? remote : base;
		const zugaengeOffen = zugaengeNeu || neueZugaenge.size > 0;
		zugaengeNeu = false; // the following PUT carries the key slots anyway
		if (data === null) {
			uebernimmVersion(p, remote);
			// Emptying ("Alles zurücksetzen") is intentional and is not merged
			if (aufheben || !remote) return sichern(null, versuch + 1, aufheben);
			// Otherwise only key slots were meant to be saved (setup, new code or new password while no plan is
			// open here). Someone on the other side has saved data in the meantime: take it over, never empty
			const d = normalize(remote);
			plan.ersetzen(d);
			zwischenspeichern(d, false);
			return zugaengeOffen ? sichern(d, versuch + 1) : undefined;
		}
		const hier = plan.daten();
		if (!hier) return uebernimmVersion(p, remote); // emptied here in the meantime, that saves itself
		// Only take over the state from the other side once merging has worked: otherwise the next
		// save would go through with the new version without merging and overwrite the other side
		const m = mergePlan(gemeinsam, hier, remote);
		uebernimmVersion(p, remote);
		plan.uebernehmen(m.data, gemeinsam, remote);
		const who = wer(p.data_updated_by, t`Jemand`);
		const zusammen = plan.daten();
		if (!zusammen) {
			vergiss(CACHE_KEY); // nothing was changed here
			fragen.melde(who ? t`${who} hat den Plan geleert.` : t`Du hast auf einem anderen Gerät den Plan geleert.`);
			return;
		}
		if (m.fremd) {
			const satz = who ? t`${who} hat gleichzeitig geändert` : t`Du hast auf einem anderen Gerät gleichzeitig geändert`;
			fragen.aenderungen(satz, aenderungen(gemeinsam, remote), ` ${t`Beides ist jetzt zusammengeführt.`}${konfliktSatz(m.konflikte)}`);
		}
		if (gleicherInhalt(zusammen, remote) && !neueZugaenge.size) return; // nothing more to save, not even new key slots
		return sichern(zusammen, versuch + 1, aufheben);
	}
	function uebernimmVersion(p: PlanAntwort, remote: unknown): void {
		version = p.version;
		mitglieder = p.members;
		base = remote;
		unterwegs = [];
		metaSchreiben();
	}
	/**
	 * An admin has moved the account into another plan or removed it. Merge nothing: the state
	 * belongs to the old plan and its password. It stays in the local copy, and the start (new plan) or the dialog
	 * here offers it as a file.
	 */
	function andererPlan(body: Antwort): never {
		const d = plan.daten();
		if (d) zwischenspeichern(d, true);
		if (body.id) neuOeffnen();
		else
			sperren({
				titel: t`Kein Zugriff mehr`,
				text: t`Du gehörst nicht mehr zu diesem Finanzplan, deine letzten Änderungen ließen sich deshalb nicht speichern. Frag den Admin, wenn das nicht stimmt.`,
				erneut: true,
				...(d && { extra: { label: t`Änderungen als Datei sichern`, fn: () => alsDatei(d) } }),
			});
		throw new Error(t`Du gehörst nicht mehr zu diesem Finanzplan.`);
	}

	/** Has someone else saved? Only asks for the version number, for the plan only after a change */
	async function nachsehen(): Promise<void> {
		if (fragtNach || modus !== 'offen' || speichert || offen || fragen.offen()) return;
		fragtNach = true;
		try {
			await abgleichen();
		} catch {
			// Without a network: next time. After the session expires, the sign-in comes on its own
		}
		fragtNach = false;
		zeigen();
	}
	async function abgleichen(): Promise<void> {
		const v0 = version; // if this device saves in the meantime, the response here is outdated
		const { body } = await api('/finance-plan/version');
		if (body.version === version && (body.id || null) === planId) return;
		const p = await planHolen();
		if (!p) {
			sperren({ titel: t`Kein Zugriff mehr`, text: t`Du gehörst nicht mehr zu diesem Finanzplan. Frag den Admin, wenn das nicht stimmt.`, erneut: true });
			return;
		}
		// Moved into another plan: reopen, which asks for its password. If something is still open here, the
		// server rejects the save and it continues there (plan_changed)
		if (p.id !== planId) {
			if (!offen && !speichert) neuOeffnen();
			return;
		}
		const remote = p.data ? await entsperren(p.data, t`Das Finanzplan-Passwort wurde geändert.`) : null;
		if (offen || speichert || version !== v0) return; // changed here in the meantime: saving will merge
		if (p.version === version) {
			mitglieder = p.members;
			base = remote;
			metaSchreiben();
			return;
		}
		// Nothing is open here: the result is the state from the other side, with this device's scenario
		const vorher = base, m = mergePlan(vorher, plan.daten(), remote);
		uebernimmVersion(p, remote);
		plan.uebernehmen(m.data, vorher, remote);
		const d = plan.daten();
		// In case something was missing here that the other side doesn't have: save it right away
		if (d && (zugaengeNeu || neueZugaenge.size || !gleicherInhalt(d, remote))) {
			zugaengeNeu = false;
			planen();
		} else if (d) zwischenspeichern(d, false);
		else vergiss(CACHE_KEY);
		if (gleicherInhalt(vorher, remote)) return; // only saved, nothing changed
		const who = wer(p.data_updated_by), liste = aenderungen(vorher, remote);
		if (liste.length) fragen.aenderungen(who ? t`Neu von ${who}` : t`Neu von deinem anderen Gerät`, liste);
		else fragen.melde(who ? t`Neuer Stand von ${who} geladen.` : t`Neuerer Stand von deinem anderen Gerät geladen.`);
	}

	/* ───────── Triggers from outside ───────── */

	/** If something is still pending and failed last time, try again now */
	async function erneutSpeichern(): Promise<void> {
		fehler = null;
		await flush();
	}
	function online(): void {
		if (offen && kannSpeichern()) void erneutSpeichern();
		else void nachsehen();
	}
	/** Every minute, as long as the page is visible */
	function takt(): void {
		if (offen && fehler && kannSpeichern() && !speichert) void erneutSpeichern();
		else void nachsehen();
	}
	/** Before leaving: what is still open goes out. The local copy on the device stays anyway */
	function abgeben(): boolean {
		if (!(offen || speichert) || !kannSpeichern()) return false;
		void flush();
		return true;
	}
	/**
	 * Signed out in another tab (or the session expired there): remove plan and keys from memory
	 * and reload, Fulmio then shows the sign-in. Without this the plan stayed open here, and every input wrote
	 * the plain-text local copy back onto the device after signing out. Unsaved changes are already in the local copy,
	 * signing out deletes it on purpose.
	 */
	function abgemeldet(): void {
		clearTimeout(timer);
		key = null;
		dek = null;
		dekRaw = null;
		modus = 'gesperrt';
		plan.ersetzen(null);
		zeigen();
		deps.neuLaden();
	}

	return {
		status,
		start,
		planen,
		merken,
		flush,
		erneutSpeichern,
		nachsehen,
		online,
		takt,
		abgeben,
		abgemeldet,
		einsetzen,
		zurueckholen,
		zuruecksetzen,
		passwortAendern,
		codeErstellen,
		geraetSperren,
		destroy(): void {
			if (offen && kannSpeichern()) void flush();
			clearTimeout(timer);
		},
	};
}
