/**
 * Saving and sync of the finance plan, without an interface.
 *
 * - The plan is on Fulmio's server, but only encrypted (envelope.ts), with a random data key. Every member has
 *   that key wrapped with their account key (account/planKey.ts), so the Fulmio password opens the plan and
 *   nobody has to do anything for it. Somebody new gets in with a code that a member shows them.
 * - Until December 30, 2026 the plan had a password and a recovery code of its own. Whoever still knows them gets in
 *   with them once more. The password goes as soon as all members have the data key, the code stays valid.
 * - A device remembers the data key next to the plain local copy, so that the plan also opens without a network.
 * - A plan can belong to several accounts (set up by an admin). Every save names the version it builds
 *   on. If someone was faster, the server answers with 409, and both changes are
 *   merged (merge.ts).
 * - Questions go through `SpeicherFragen` (components/financePlan/dialoge), changes through `PlanZugang` (sitzung.ts).
 */
import { plural, t } from '@lingui/core/macro';
import { newPass, openPass, openPlanKey, planKeyFor, type Pass, type PlanKey } from '../account/planKey';
import { keyProof, type AccountKey } from '../account/secrets';
import { locale } from '../i18n/language';
import { DEVICE_CACHE_PREFIX, DEVICE_CODE_HINT_PREFIX, DEVICE_META_PREFIX } from '../financePlanDevice';
import { aenderungen, type Aenderung } from './aenderungen';
import { ApiFehler, type Anfrage } from './anfrage';
import { serialize } from './datenFile';
import * as envelope from './envelope';
import type { AnyEnvelope, EnvelopeV2, KeySlot } from './envelope';
import { gleicherInhalt, konfliktSatz, mergePlan, mitSzenario, type MergeErgebnis } from './merge';
import { heuteDatum, normalize, type FinanzDaten } from './model';
import type { SchluesselSpeicher } from './schluesselSpeicher';
import { Stand } from './stand';

/** A paragraph in a dialog */
export interface Absatz {
	text: string;
	klein?: boolean;
}

/** What is asked for: the Fulmio password, that of the finance plan from before, a recovery code, or the code of another member */
export type GeheimnisArt = 'fulmio' | 'frueher' | 'code' | 'einlass';
export interface GeheimnisWeg<T> {
	art: GeheimnisArt;
	titel: string;
	text: Absatz[];
	ok: string;
	/** Leads here from the others */
	link?: string;
	/** works with the input and throws a message if it doesn't fit; the dialog then stays open */
	pruefen(eingabe: string): Promise<T>;
}
export interface GeheimnisFrage<T> {
	/** The first one is asked, the others are behind a link */
	wege: GeheimnisWeg<T>[];
	/** can be canceled; otherwise there is no going on without it */
	abbrechen?: boolean;
	/** Text of a link for whoever has none of it. The answer is null then. */
	aufgeben?: string;
}

export interface SpeicherFragen {
	/** null: canceled or given up */
	geheimnis<T>(frage: GeheimnisFrage<T>): Promise<T | null>;
	/**
	 * Shows a new recovery code. `anlegen` runs once it is written down; if it throws, the dialog stays open.
	 * `passwort`: it still has to be asked for.
	 */
	code(frage: { code: string; pflicht: boolean; passwort: boolean; anlegen(passwort: string): Promise<void> }): Promise<boolean>;
	/** Shows a code that lets in one more member */
	einlass(frage: { code: string; namen: string[] }): void;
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

/** The account of this person on this device (account/here.ts) */
export interface Konto {
	/** null: the device has not seen the Fulmio password since December 30, 2026 */
	schluessel(): Promise<{ key: AccountKey; fruehere: readonly AccountKey[]; mitCode: boolean } | null>;
	/** false: the password is right, but the key only opens with the recovery code */
	oeffnen(passwort: string): Promise<boolean>;
	oeffnenMitCode(passwort: string, code: string): Promise<void>;
	/** Another account key, for whoever has lost password and code */
	neuAnfangen(passwort: string, code: string): Promise<void>;
	neuerCode(): string;
	codeSetzen(passwort: string, code: string): Promise<void>;
}

export interface SpeicherDeps {
	konto: Konto;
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
	/** The server has the data key for them */
	has_key: boolean;
}
interface PlanAntwort {
	id: string;
	version: number;
	data: string | null;
	members: Mitglied[];
	data_updated_by: string | null;
	/** The data key for this account */
	key: PlanKey | null;
	/** Without it: what the code of another member opens */
	pass?: Pass | null;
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
	/** Of a finance plan password from before, on devices that have not opened the plan since */
	salt?: string;
	iter?: number;
	/** Key slots from before (public, the data key in them is wrapped), so that the device can also save without a network */
	keys?: KeySlot[];
}
/** What a device remembers in IndexedDB. The plan lies next to it in plain text anyway. */
interface Gemerkt {
	planId: string;
	raw: Uint8Array<ArrayBuffer>;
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
	/** The recovery code of the account opens the plan too */
	mitCode: boolean;
	/** The Fulmio password opens it on every device. Otherwise it has to be asked for once. */
	gesichert: boolean;
	/** Names of members who need a code to get in */
	warten: string[];
	/** there is a key, saving is possible */
	bereit: boolean;
}

const meldung = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));
const istSchluessel = (k: unknown): k is CryptoKey => !!k && (k as CryptoKey).type === 'secret';

/** Said to the person already, nothing else can go on */
class Verschlossen extends Error {}

export type Speicher = ReturnType<typeof createSpeicher>;

export function createSpeicher(deps: SpeicherDeps, plan: PlanZugang, fragen: SpeicherFragen) {
	const { userId } = deps;
	const CACHE_KEY = DEVICE_CACHE_PREFIX + userId;
	const META_KEY = DEVICE_META_PREFIX + userId;
	const CODE_HINWEIS_KEY = DEVICE_CODE_HINT_PREFIX + userId;
	/** Keys from finance plan passwords, by salt. Only read, nothing new is put there any more. */
	const KEY_PRAEFIX = 'sa-key:' + userId + ':';
	const DEK_ID = 'sa-dek:' + userId;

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
	let dek: CryptoKey | null = null;
	/** The bytes of the data key, for wrapping it */
	let dekRaw: Uint8Array<ArrayBuffer> | null = null;
	/** The data key for this account, as the server has it */
	let platz: PlanKey | null = null;
	/** Slots in the envelope from before: for the finance plan password as long as somebody needs it, and for its recovery code */
	let zugaenge: KeySlot[] = [];
	/** A plan in format v1: the key from the finance plan password encrypts the plan itself, there is no data key yet */
	let v1: { kek: CryptoKey; salt: string; iter: number } | null = null;
	let mitCode = false;
	let gesichert = false;
	/**
	 * Identifiers (iv) of the envelopes sent out since the last confirmed save. If the connection breaks
	 * after saving, one of them is on the server without this device knowing.
	 */
	let unterwegs: string[] = [];
	let fragtNach = false;

	const mitPasswort = (keys: KeySlot[]): boolean => keys.some((k) => k.type === 'password');
	const andere = (): string[] => mitglieder.filter((x) => x.user_id !== userId).map((x) => x.username);
	/** Members nothing opens the plan for yet. With the password from before they get in by themselves. */
	const warten = (): string[] => (v1 || mitPasswort(zugaenge) ? [] : mitglieder.filter((x) => x.user_id !== userId && !x.has_key).map((x) => x.username));
	const kannSpeichern = (): boolean => modus === 'offen' && !!(dek || v1);
	const status = new Stand<SpeicherStatus>(() => ({ modus: 'laedt', gespeichertUm: null, speichert: false, offen: false, fehler: null, andere: [], mitCode: false, gesichert: false, warten: [], bereit: false }));
	/** After every change here: what the header and the save dialog show */
	function zeigen(): void {
		const gleich = (neu: string[], alt: string[]) => (neu.join('\n') === alt.join('\n') ? alt : neu);
		status.update({
			modus,
			gespeichertUm,
			speichert,
			offen,
			fehler,
			andere: gleich(andere(), status.state.andere),
			mitCode,
			gesichert,
			warten: gleich(warten(), status.state.warten),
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
	const metaSchreiben = (): void => schreibe(META_KEY, { planId, version, ...(v1 && { salt: v1.salt, iter: v1.iter }), keys: zugaenge } satisfies Meta);

	/* ───────── Server ───────── */

	const api = (path: string, opts?: { method?: string; body?: string }) => deps.anfrage<Antwort>(path, opts);
	async function planHolen(): Promise<PlanAntwort | null> {
		const p = (await api('/finance-plan')).body.plan ?? null;
		if (p) platz = p.key;
		return p;
	}

	/* ───────── Data key ───────── */

	/** The data key of a plan that is open now */
	async function nimm(raw: Uint8Array<ArrayBuffer>, keys: KeySlot[]): Promise<void> {
		dekRaw = raw;
		dek = await envelope.importDataKey(raw);
		zugaenge = keys;
		v1 = null;
	}
	async function merkeDek(): Promise<void> {
		if (!dekRaw || !planId) return;
		try {
			await deps.schluessel.set(DEK_ID, { planId, raw: dekRaw } satisfies Gemerkt);
		} catch {
			// private window: only applies until closing
		}
	}
	async function gemerkterDek(): Promise<Uint8Array<ArrayBuffer> | null> {
		try {
			const g = (await deps.schluessel.get(DEK_ID)) as Gemerkt | undefined;
			return g?.planId === planId && g.raw.length === 32 ? g.raw : null;
		} catch {
			return null;
		}
	}
	/** Keys from passwords typed in this session: two devices can switch a plan over at the same moment */
	const getippt = new Map<string, CryptoKey>();
	/** Remembered on this device from the time of the finance plan password */
	async function gemerkterSchluessel(salt: string): Promise<CryptoKey | null> {
		const hier = getippt.get(salt);
		if (hier) return hier;
		try {
			const k = await deps.schluessel.get(KEY_PRAEFIX + salt);
			return istSchluessel(k) ? k : null;
		} catch {
			return null;
		}
	}
	async function kontoSchluessel() {
		const k = await deps.konto.schluessel().catch(() => null);
		mitCode = !!k?.mitCode;
		return k;
	}

	/** The data key wrapped for this account, if the server does not have it like that yet. null: it has, or this device cannot. */
	async function neuerPlatz() {
		const k = dekRaw && (await kontoSchluessel());
		gesichert = !!k;
		if (!k || !dekRaw) return null;
		const neu = await planKeyFor(dekRaw, k.key);
		return platz?.key_id === neu.key_id && platz.data_id === neu.data_id ? null : neu;
	}
	/** From then on the Fulmio password opens the plan, on every device of this account. true: it did not before. */
	async function sichernFuerKonto(): Promise<boolean> {
		const neu = await neuerPlatz();
		if (!neu || !planId) return false;
		await api('/finance-plan/key', { method: 'PUT', body: JSON.stringify({ plan_id: planId, key: neu }) });
		platz = neu;
		return true;
	}

	/** The key a plan is encrypted with from now on. A new plan or one in format v1 gets it here. */
	async function datenschluessel(): Promise<CryptoKey> {
		if (dek) return dek;
		const neu = await envelope.newDataKey(), alt = v1;
		// Whoever shares the plan and has not opened it since needs the password from before once more
		await nimm(neu.raw, alt ? [await envelope.wrapSlot(neu.raw, alt.kek, 'password', alt.salt, alt.iter)] : []);
		return dek!;
	}

	/* ───────── Opening ───────── */

	const alsWort = (namen: string[]): string => namen.join(', ');

	/**
	 * Asks for the Fulmio password: on a device that was signed in before December 30, 2026, and where the
	 * account key does not open with it. null: canceled.
	 */
	async function fulmioPasswort(abbrechen: boolean): Promise<string | null> {
		let zu = false;
		const passwort = await fragen.geheimnis({
			abbrechen,
			wege: [
				{
					art: 'fulmio',
					titel: t`Einmal dein Fulmio-Passwort`,
					text: [{ text: t`Es öffnet jetzt auch deinen Finanzplan, ein eigenes Passwort dafür brauchst du nicht mehr. Dieses Gerät fragt danach nicht wieder.` }],
					ok: t`Öffnen`,
					async pruefen(eingabe) {
						zu = !(await deps.konto.oeffnen(eingabe));
						return eingabe;
					},
				},
			],
		});
		if (passwort === null || !zu) return passwort;
		const offenMitCode = await fragen.geheimnis({
			wege: [
				{
					art: 'code',
					titel: t`Dein Recovery-Code`,
					text: [
						{ text: t`Dein Passwort wurde neu gesetzt und kennt deinen Schlüssel noch nicht. Gib einmal deinen Recovery-Code ein.` },
						{ text: t`Oder melde dich zuerst auf einem Gerät an, auf dem du den Finanzplan noch öffnen kannst, und lade diese Seite dann neu.`, klein: true },
					],
					ok: t`Öffnen`,
					async pruefen(code) {
						await deps.konto.oeffnenMitCode(passwort, code);
						return true;
					},
				},
			],
			aufgeben: t`Ich habe beides nicht`,
		});
		if (!offenMitCode) {
			const code = deps.konto.neuerCode();
			await fragen.code({ code, pflicht: true, passwort: false, anlegen: () => deps.konto.neuAnfangen(passwort, code) });
		}
		return passwort;
	}
	/** The code from before only resets the password. `passwort`: at hand, then nobody has to type it again. */
	async function codeAnlegen(pflicht: boolean, passwort: string | null): Promise<boolean> {
		const code = deps.konto.neuerCode();
		const da = await fragen.code({ code, pflicht, passwort: passwort === null, anlegen: (eingabe) => deps.konto.codeSetzen(passwort ?? eingabe, code) });
		await kontoSchluessel();
		zeigen();
		return da;
	}

	/** Opens an envelope without asking anybody: with what this session, this device or this account has. undefined: that is not enough. */
	async function ohneFrage(env: AnyEnvelope): Promise<{ d: unknown } | undefined> {
		if (env.v !== 2) {
			const kek = v1?.salt === env.salt ? v1.kek : await gemerkterSchluessel(env.salt);
			const d = kek && (await envelope.decrypt(env, kek).then((d) => ({ d }), () => null));
			if (!d) return undefined;
			[dek, dekRaw, zugaenge, v1] = [null, null, [], { kek: kek!, salt: env.salt, iter: env.iter }];
			return d;
		}
		const k = await kontoSchluessel();
		const wege: (() => Promise<Uint8Array<ArrayBuffer> | null>)[] = [
			async () => dekRaw,
			gemerkterDek,
			async () => (platz && k ? openPlanKey(platz, [k.key, ...k.fruehere]) : null),
			...env.keys
				.filter((slot) => slot.type === 'password')
				.map((slot) => async () => {
					const kek = await gemerkterSchluessel(slot.salt);
					return kek && envelope.unwrapSlot(slot, kek);
				}),
		];
		for (const weg of wege) {
			const raw = await weg().catch(() => null);
			const d = raw && (await oeffneMit(env, raw).catch(() => null));
			if (d) return d;
		}
		return undefined;
	}
	async function oeffneMit(env: EnvelopeV2, raw: Uint8Array<ArrayBuffer>): Promise<{ d: unknown }> {
		const d = await envelope.decrypt(env, await envelope.importDataKey(raw));
		await nimm(raw, env.keys);
		return { d };
	}

	/** Decrypts what the server has, and only asks if there is no other way */
	async function entsperren(p: PlanAntwort): Promise<unknown> {
		const env = JSON.parse(p.data!) as AnyEnvelope;
		let auf = await ohneFrage(env);
		if (!auf && !(await kontoSchluessel())) {
			const passwort = await fulmioPasswort(false);
			auf = await ohneFrage(env);
			if (passwort !== null && !(await kontoSchluessel())?.mitCode) nachher = () => codeAnlegen(false, passwort);
		}
		const wege = auf ? [] : wegeHinein(p, env);
		if (wege.length) auf = (await fragen.geheimnis({ wege, aufgeben: t`Ich habe nichts davon` })) ?? undefined;
		return auf ? auf.d : verloren(p);
	}
	/** What comes once the plan is open */
	let nachher: (() => Promise<unknown>) | null = null;

	/** How somebody gets in whose account does not have the data key yet, the most likely first */
	function wegeHinein(p: PlanAntwort, env: AnyEnvelope): GeheimnisWeg<{ d: unknown }>[] {
		const drin = p.members.filter((x) => x.user_id !== userId && x.has_key).map((x) => x.username);
		const keys = env.v === 2 ? env.keys : [];
		const wege: GeheimnisWeg<{ d: unknown }>[] = [];
		const frueher: GeheimnisWeg<{ d: unknown }> = {
			art: 'frueher',
			titel: t`Ein letztes Mal das Finanzplan-Passwort`,
			text: [{ text: t`Es wurde beim Einrichten des Plans festgelegt. Danach öffnet ihn dein Fulmio-Passwort, auf jedem Gerät.` }],
			ok: t`Öffnen`,
			link: t`Ich kenne das frühere Finanzplan-Passwort`,
			async pruefen(eingabe) {
				if (env.v === 2) {
					const { raw, kek, slot } = await envelope.openSlot(env, eingabe, 'password');
					getippt.set(slot.salt, kek);
					return oeffneMit(env, raw);
				}
				const kek = await envelope.deriveKey(eingabe, env.salt, env.iter), d = await envelope.tryKey(env, kek);
				getippt.set(env.salt, kek);
				[dek, dekRaw, zugaenge, v1] = [null, null, [], { kek, salt: env.salt, iter: env.iter }];
				return { d };
			},
		};
		if (env.v !== 2 || mitPasswort(keys)) wege.push(frueher);
		if (drin.length && env.v === 2) {
			wege.push({
				art: 'einlass',
				titel: t`Lass dich hereinlassen`,
				text: [
					{ text: t`Der Plan ist verschlüsselt, deshalb kann dich nur jemand hereinlassen, der ihn schon öffnet: ${alsWort(drin)}.` },
					{ text: t`Dort im Finanzplan oben auf „Gespeichert“ tippen, dann auf „Jemanden hereinlassen“. Den Code von dort gibst du hier ein.`, klein: true },
				],
				ok: t`Öffnen`,
				link: t`Mit einem Code von ${alsWort(drin)} öffnen`,
				async pruefen(eingabe) {
					const { pass } = (await planHolen()) ?? {};
					if (!pass) throw new Error(t`Gerade gibt es keinen Code für dich. Lass dir einen neuen zeigen.`);
					const raw = await openPass(pass, eingabe);
					if (!raw) throw new Error(t`Der Code passt nicht. Vergleich ihn noch einmal.`);
					return oeffneMit(env, raw);
				},
			});
		}
		if (env.v === 2 && keys.some((k) => k.type === 'recovery')) {
			wege.push({
				art: 'code',
				titel: t`Mit dem früheren Code öffnen`,
				text: [{ text: t`Gib den Wiederherstellungscode des Finanzplans ein, den ihr beim Einrichten notiert habt. Er beginnt mit PLAN.` }],
				ok: t`Öffnen`,
				link: t`Ich habe den Code, der mit PLAN beginnt`,
				pruefen: async (eingabe) => oeffneMit(env, (await envelope.openSlot(env, eingabe, 'recovery')).raw),
			});
		}
		return wege;
	}
	/** Nothing opens the plan here. It stays as it is until somebody decides otherwise. */
	function verloren(p: PlanAntwort): never {
		sperren({
			titel: t`Der Plan geht hier nicht auf`,
			text: t`Er ist verschlüsselt, und dieses Konto hat den Schlüssel dafür nicht mehr. Kannst du ihn auf einem anderen Gerät noch öffnen, melde dich dort an und lade diese Seite dann neu.`,
			erneut: true,
			// With others in there it is not theirs alone to empty
			...(p.members.length === 1 && { extra: { label: t`Neuen Plan beginnen`, fn: () => void neuBeginnen(p) } }),
		});
		throw new Verschlossen();
	}
	async function neuBeginnen(p: PlanAntwort): Promise<void> {
		const ok = await fragen.bestaetigen({
			titel: t`Mit einem leeren Plan beginnen?`,
			text: t`Der bisherige bleibt 30 Tage lang verschlüsselt liegen, falls doch noch ein Gerät auftaucht, das ihn öffnet.`,
			ok: t`Neu beginnen`,
			gefahr: true,
		});
		if (!ok) return deps.neuLaden();
		[planId, version, mitglieder] = [p.id, p.version, p.members];
		try {
			await sichern(null, 0, true);
		} catch (e) {
			fragen.melde(meldung(e));
		}
		deps.neuLaden();
	}

	/** A plan that is not there yet needs an account key and a code that opens it, nothing else */
	async function einrichten(): Promise<void> {
		const passwort = (await kontoSchluessel()) ? null : await fulmioPasswort(false);
		if (!(await kontoSchluessel())?.mitCode) await codeAnlegen(true, passwort);
	}

	/* ───────── What the save dialog triggers ───────── */

	/** The device gets the account key, and with it the plan on all others */
	async function kontoSichern(): Promise<void> {
		const passwort = await fulmioPasswort(true);
		if (passwort === null) return;
		try {
			await sichernFuerKonto();
		} catch (e) {
			fragen.melde(t`Das hat nicht geklappt: ${meldung(e)}`);
		}
		zeigen();
		if (!mitCode) await codeAnlegen(false, passwort);
	}
	async function codeErstellen(): Promise<void> {
		if (await codeAnlegen(false, null)) fragen.melde(t`Neuer Recovery-Code gespeichert. Er gilt für dein ganzes Fulmio-Konto.`);
	}
	/** Shows a code with which another member gets in */
	async function hereinlassen(): Promise<void> {
		if (!(await kontoSchluessel()) && (await fulmioPasswort(true)) === null) return;
		try {
			await sichernFuerKonto();
			const k = await kontoSchluessel();
			if (!k || !dekRaw || !planId) throw new Error(t`Speichere den Plan zuerst einmal.`);
			const { code, pass } = await newPass(dekRaw);
			await api('/finance-plan/pass', { method: 'PUT', body: JSON.stringify({ plan_id: planId, key_id: k.key.id, proof: await keyProof(k.key), pass }) });
			fragen.einlass({ code, namen: warten() });
		} catch (e) {
			fragen.melde(t`Das hat nicht geklappt: ${meldung(e)}`);
		}
		zeigen();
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
	 * Opens an earlier version without changing this session's keys. Mostly the data key is the same, otherwise the
	 * dialog asks for the finance plan password or the code of that time. null: canceled.
	 */
	async function oeffneFrueheren(env: AnyEnvelope): Promise<{ d: unknown } | null> {
		const mit = async (raw: Uint8Array<ArrayBuffer>) => ({ d: await envelope.decrypt(env, await envelope.importDataKey(raw)) });
		const keys = env.v === 2 ? env.keys : [];
		if (env.v === 2 && dek) {
			const d = await envelope.decrypt(env, dek).then((d) => ({ d }), () => null);
			if (d) return d;
		}
		for (const salt of env.v === 2 ? keys.filter((k) => k.type === 'password').map((k) => k.salt) : [env.salt]) {
			const kek = await gemerkterSchluessel(salt);
			const d = kek && (await (env.v === 2 ? envelope.unwrapSlot(keys.find((k) => k.salt === salt)!, kek).then(mit) : envelope.decrypt(env, kek).then((d) => ({ d }))).catch(() => null));
			if (d) return d;
		}
		const wege: GeheimnisWeg<{ d: unknown }>[] = [];
		if (env.v !== 2 || mitPasswort(keys)) {
			wege.push({
				art: 'frueher',
				titel: t`Früheres Finanzplan-Passwort`,
				text: [{ text: t`Dieser Stand ist anders verschlüsselt als der jetzige. Gib das Finanzplan-Passwort ein, das damals galt.` }],
				ok: t`Öffnen`,
				pruefen: async (eingabe) => (env.v === 2 ? mit((await envelope.openSlot(env, eingabe, 'password')).raw) : { d: await envelope.tryKey(env, await envelope.deriveKey(eingabe, env.salt, env.iter)) }),
			});
		}
		if (env.v === 2 && keys.some((k) => k.type === 'recovery')) {
			wege.push({
				art: 'code',
				titel: t`Früheren Stand mit Code öffnen`,
				text: [{ text: t`Gib den Wiederherstellungscode ein, der damals galt. Er beginnt mit PLAN.` }],
				ok: t`Öffnen`,
				link: t`Mit dem damaligen Wiederherstellungscode öffnen`,
				pruefen: async (eingabe) => mit((await envelope.openSlot(env, eingabe, 'recovery')).raw),
			});
		}
		if (!wege.length) throw new Error(t`Er ist mit einem Schlüssel gesichert, den es nicht mehr gibt.`);
		return fragen.geheimnis({ wege, abbrechen: true });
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
	 * plan. The start then opens that one.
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
			else hinweise();
			return;
		}
		planId = p?.id ?? null;
		version = p?.version ?? 0;
		mitglieder = p?.members ?? [];
		let data: unknown = null;
		try {
			if (p?.data) data = await entsperren(p);
			else await einrichten();
		} catch (e) {
			if (e instanceof Verschlossen) return;
			throw e;
		}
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
			// Save an empty, encrypted state right away: whoever shares the plan and opens it now has to be let in
			// instead of beginning with a data key of their own
			if (!p?.data) {
				try {
					await sichern(null);
				} catch (e) {
					fehler = meldung(e);
				}
				zeigen();
			}
		}
		await umstellen(!!p?.data);
		await merkeDek();
		zeigen();
		const danach = nachher;
		nachher = null;
		if (danach) await danach();
		if (hinweis) fragen.aenderungen(hinweis.satz, hinweis.liste, hinweis.nachsatz);
		else hinweise();
		if (uebrig) await verwaist(uebrig.d, uebrig.titel, uebrig.text);
	}
	/** The Fulmio password opens the plan from now on, if this device can see to it */
	async function umstellen(gabEs: boolean): Promise<void> {
		const war = platz;
		try {
			// A plan in format v1 only gets its data key with the next save
			if (v1 && plan.daten() && (await kontoSchluessel())) {
				offen = true;
				await flush();
			} else await sichernFuerKonto();
		} catch {
			// Without a connection: the next save takes it along
		}
		if (gabEs && !war && platz) fragen.melde(t`Deinen Finanzplan öffnet jetzt dein Fulmio-Passwort. Ein eigenes brauchst du dafür nicht mehr.`);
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
		if (!cache?.data || !meta) return false;
		planId = meta.planId;
		version = meta.version;
		const raw = await gemerkterDek();
		if (raw) await nimm(raw, meta.keys ?? []);
		else {
			// Not opened since the plan had a password of its own
			const kek = meta.salt ? await gemerkterSchluessel(meta.salt) : null;
			const slot = meta.keys?.find((x) => x.type === 'password' && x.salt === meta.salt);
			const dabei = kek && slot ? await envelope.unwrapSlot(slot, kek).catch(() => null) : null;
			if (dabei) await nimm(dabei, meta.keys!);
			else if (kek && !meta.keys?.length) v1 = { kek, salt: meta.salt!, iter: meta.iter ?? envelope.KDF_ITER };
			else return false;
		}
		// Unsaved changes build on the state that is remembered with them
		if (!cache.unsynced) base = cache.data;
		else {
			base = cache.base;
			if (Number.isInteger(cache.baseVersion)) version = cache.baseVersion!;
			if (Array.isArray(cache.unterwegs)) unterwegs = cache.unterwegs;
		}
		gesichert = !!(await kontoSchluessel());
		modus = 'offen';
		offen = cache.unsynced;
		fehler = t`Keine Verbindung zu Fulmio.`;
		plan.ersetzen(normalize(cache.data));
		zeigen();
		return true;
	}
	/** What somebody should do so that nobody loses the plan. One thing at a time, and each of them once per device and plan. */
	function hinweise(): void {
		if (!plan.daten() || modus !== 'offen') return;
		const wartet = warten();
		const hinweis = !gesichert
			? { was: 'passwort', text: t`Neu: Dein Fulmio-Passwort öffnet auch den Finanzplan, auf jedem Gerät. Dafür brauchen wir es hier einmal.`, label: t`Eingeben`, fn: kontoSichern }
			: wartet.length
				? { was: ['einlass', ...wartet].join('|'), text: plural(wartet.length, { one: `${alsWort(wartet)} kann den Plan noch nicht öffnen.`, other: `${alsWort(wartet)} können den Plan noch nicht öffnen.` }), label: t`Hereinlassen`, fn: hereinlassen }
				: !mitCode
					? { was: 'code', text: t`Vergisst du dein Fulmio-Passwort, ist der Finanzplan verloren. Ein neuer Recovery-Code rettet beides.`, label: t`Code zeigen`, fn: codeErstellen }
					: null;
		if (!hinweis) return;
		const kennung = [planId, hinweis.was].join('|');
		try {
			if (localStorage.getItem(CODE_HINWEIS_KEY) === kennung) return;
			localStorage.setItem(CODE_HINWEIS_KEY, kennung);
		} catch {
			return;
		}
		fragen.melde(hinweis.text, { label: hinweis.label, fn: () => void hinweis.fn() });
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
		const schluessel = await datenschluessel(), neu = await neuerPlatz();
		// Nobody needs the password from before any more. The code stays: it may be the only thing somebody has written down.
		const alleDrin = (neu || platz) && mitglieder.every((x) => x.user_id === userId || x.has_key);
		const keys = alleDrin ? zugaenge.filter((k) => k.type !== 'password') : zugaenge;
		if (!neu && !platz && !mitPasswort(keys)) throw new Error(t`Der Finanzplan braucht einmal dein Fulmio-Passwort. Lade die Seite neu.`);
		const env = await envelope.encryptV2(data, schluessel, keys);
		unterwegs = [...unterwegs, envelope.umschlagId(env)].slice(-20);
		// With the identifier, in case the page is closed before the response arrives
		const vorAntwort = plan.daten();
		if (vorAntwort) zwischenspeichern(vorAntwort, true);
		// plan_id: the server only saves into this plan. checkpoint: it keeps the replaced version in any case
		const { status: code, body } = await api('/finance-plan', { method: 'PUT', body: JSON.stringify({ data: env, base_version: version, plan_id: planId, checkpoint: aufheben, ...(neu && { key: neu }) }) });
		if (code === 409 && body.plan_changed) andererPlan(body);
		if (code !== 409) {
			version = body.version;
			if (body.id) planId = body.id;
			base = data;
			unterwegs = [];
			if (neu) platz = neu;
			zugaenge = keys;
			metaSchreiben();
			await merkeDek();
			return;
		}
		if (versuch >= 2) throw new Error(t`Der Plan wird gerade gleichzeitig woanders geändert. Lade die Seite neu.`);
		const p = await planHolen();
		if (!p) throw new Error(t`Dein Finanzplan wurde nicht gefunden. Lade die Seite neu.`);
		const remote = p.data ? await entsperren(p) : null;
		// The state on the other side is from here, only the response got lost: then everything further builds on it.
		// Measured against the older state, a change taken back since then would silently come back
		const gemeinsam = envelope.eigeneSpeicherung(p.data, unterwegs) ? remote : base;
		if (data === null) {
			uebernimmVersion(p, remote);
			// Emptying ("Alles zurücksetzen") is intentional and is not merged
			if (aufheben || !remote) return sichern(null, versuch + 1, aufheben);
			// Otherwise an empty plan was only meant to be set up. Someone on the other side has saved data in the
			// meantime: take it over, never empty
			const d = normalize(remote);
			plan.ersetzen(d);
			zwischenspeichern(d, false);
			return;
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
		if (gleicherInhalt(zusammen, remote)) return; // nothing more to save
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
	 * belongs to the old plan and its key. It stays in the local copy, and the start (new plan) or the dialog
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
		// Moved into another plan: reopen, which opens or sets up that one. If something is still open here, the
		// server rejects the save and it continues there (plan_changed)
		if (p.id !== planId) {
			if (!offen && !speichert) neuOeffnen();
			return;
		}
		const remote = p.data ? await entsperren(p) : null;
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
		if (d && !gleicherInhalt(d, remote)) planen();
		else if (d) zwischenspeichern(d, false);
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
		dek = null;
		dekRaw = null;
		v1 = null;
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
		kontoSichern,
		codeErstellen,
		hereinlassen,
		destroy(): void {
			if (offen && kannSpeichern()) void flush();
			clearTimeout(timer);
		},
	};
}
