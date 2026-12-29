/**
 * Finance plan: merging two versions. If this device (`local`) and someone else (`remote`) have made
 * changes since the last common version (`base`, as it was last on the server), both changes end up
 * in the plan.
 *
 * - Scenarios, items, goals and bookings are matched by their ID, everything else field by field
 *   (basic settings, actual balances and monthly values per month, names and retirement per person).
 * - If both changed the same field differently, the input from this device applies.
 * - If one side deleted something and the other changed it, it is kept with the change.
 * - The active scenario belongs to the device: it is not merged, and switching is not a change to
 *   the plan.
 *
 * Without a common version (older local copies) the two are combined: nothing is lost, but deleted
 * entries can reappear.
 */
import { t } from '@lingui/core/macro';
import { listOf } from '../i18n/format';
import { MAX_SZENARIEN, normalize, RENTE_BIS, SCHWANKUNG_STANDARD, type FinanzDaten } from './model';

type Obj = Record<string, unknown>;

export interface Konflikt {
	/** feld: both changed the same thing · geloescht: deleted and changed at once · zuviel: scenario no longer fit */
	art: 'feld' | 'geloescht' | 'zuviel';
	/** Where, for humans: "Miete", Grundlagen, scenario "Basis" */
	wo: string;
}

export interface MergeErgebnis {
	data: FinanzDaten | null;
	konflikte: Konflikt[];
	/** Something was changed on the other side since the common version */
	fremd: boolean;
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o: Obj, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** Same content, key order does not matter, missing and undefined are equal */
export function gleich(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => gleich(x, b[i]));
	if (isObj(a)) {
		if (!isObj(b)) return false;
		const ka = Object.keys(a).filter((k) => a[k] !== undefined);
		const kb = Object.keys(b).filter((k) => b[k] !== undefined);
		return ka.length === kb.length && ka.every((k) => gleich(a[k], own(b, k)));
	}
	return false;
}

/** What only concerns this device does not count as content */
const ANSICHT = new Set(['aktivesSzenario', 'geaendert']);
function inhalt(d: unknown): Obj | null {
	if (!isObj(d)) return null;
	const out: Obj = {};
	for (const k of Object.keys(d)) if (!ANSICHT.has(k)) out[k] = d[k];
	return out;
}

/** Same plan, apart from the selected scenario and the time of the last change */
export const gleicherInhalt = (a: unknown, b: unknown): boolean => gleich(inhalt(a), inhalt(b));

/** Sets the scenario this device shows, if it still exists in the plan */
export function mitSzenario<T>(d: T, id: unknown): T {
	if (!isObj(d) || typeof id !== 'string' || !Array.isArray(d.szenarien)) return d;
	return d.szenarien.some((s) => isObj(s) && s.id === id) ? ({ ...d, aktivesSzenario: id } as T) : d;
}

/** Sections of the plan and of a scenario, for the message */
const BEREICH: Record<string, string> = {
	grund: t({ message: 'Grundlagen', context: 'in a sentence' }),
	ist: t({ message: 'Ist-Stände', context: 'in a sentence' }),
	istDepot: t({ message: 'Ist-Stände des Depots', context: 'in a sentence' }),
	monate: t({ message: 'Monatswerte', context: 'in a sentence' }),
	rente: t({ message: 'Ruhestand', context: 'in a sentence' }),
	personen: t({ message: 'Namen', context: 'in a sentence' }),
	depot: t({ message: 'Depot', context: 'in a sentence' }),
	steuer: t({ message: 'Steuern auf Zinsen und Gewinne', context: 'in a sentence' }),
};

function eintrag(feld: string, x: unknown): string {
	const o = isObj(x) ? x : {};
	const name = typeof o.name === 'string' && o.name ? o.name : '';
	if (feld === 'szenarien') return t({ message: `Szenario „${name}“`, context: 'in a sentence' });
	if (feld === 'buchungen') return typeof o.text === 'string' && o.text ? t`„${o.text}“` : t`eine Buchung im Rücklagenkonto`;
	if (feld === 'kredite') return t({ message: `Kredit „${name}“`, context: 'in a sentence' });
	if (feld === 'werte') return t({ message: `Vermögenswert „${name}“`, context: 'in a sentence' });
	if (feld === 'plaene') return t`ein Zeitraum fürs Depot`;
	if (feld === 'privat') return name ? t`private Ausgabe „${name}“` : t`eine private Ausgabe`;
	return name ? t`„${name}“` : t`ein Eintrag`;
}

const mitIds = (a: unknown[]): a is Obj[] => a.every((x) => isObj(x) && typeof x.id === 'string');

/** Where an object sits in the plan: top level, scenario, monthly values, retirement or investment account of a scenario, otherwise '' */
type Ebene = 'plan' | 'szenario' | 'monate' | 'rente' | 'depot' | '';

/**
 * What a missing entry means where missing does not mean "deleted" but "empty": a monthly value without
 * correction and note is dropped, as are the actual balances of the investment account without an entry and
 * the list of private expenses once it is empty;
 * names are missing as long as none is set. Retirement, investment account and taxes only count as empty if they did
 * not exist in the common version yet (newly created on both sides), otherwise the deletion stands.
 * Without this the empty value from here beat the real value from the other device (investment account 0 € instead
 * of 25,000 €), and a correction set to 0 came back as soon as the month's note was changed on the other device.
 * The statutory pension details in a scenario's retirement are missing as long as nothing is set:
 * switched off for person 1 here and on for person 2 on the other device yields person 2. The same goes for the
 * emergency fund in the investment account: missing means 0, "Sparkonto nicht antasten": missing means off,
 * volatility: missing means the suggestion.
 */
function leerwert(ebene: Ebene, key: string, basis: unknown): unknown {
	if (ebene === 'monate') return { korrektur: 0, notiz: '' };
	if (ebene === 'depot' && key === 'notgroschen') return 0;
	if (ebene === 'depot' && key === 'halten') return false;
	if (ebene === 'depot' && key === 'schwankung') return SCHWANKUNG_STANDARD;
	if (ebene === 'rente') {
		if (key === 'gesetzlich' || key === 'lang45') return [false, false];
		if (key === 'erreicht') return [0, 0];
	}
	if (ebene === 'plan') {
		if (key === 'istDepot') return {};
		if (key === 'personen') return [1, 2].map((w) => t`Person ${w}`);
		if (key === 'privat') return [];
		if (key === 'rente' && basis === undefined) return { personen: [{ geburt: null, bis: RENTE_BIS }, { geburt: null, bis: RENTE_BIS }] };
	}
	if (ebene === 'szenario') {
		if (key === 'kredite') return [];
		if (key === 'werte') return [];
		if (key === 'depot' && basis === undefined) return { start: 0, rendite: 0, plaene: [] };
		if (key === 'steuer' && basis === undefined) return { satz: 0, frei: 0, teilfrei: 0 };
	}
	return undefined;
}

/** Do all entries with an ID have one? Only then is normalize safe (otherwise it assigns new, random IDs). */
function hatIds(d: Obj): boolean {
	const ids = (xs: unknown) => !Array.isArray(xs) || xs.every((x) => !isObj(x) || typeof x.id === 'string');
	if (!Array.isArray(d.szenarien) || !ids(d.szenarien)) return false;
	for (const s of d.szenarien) {
		if (!isObj(s)) continue;
		if (!ids(s.posten) || !ids(s.etappen) || !ids(s.kredite) || !ids(s.werte) || (isObj(s.depot) && !ids(s.depot.plaene))) return false;
	}
	return (!isObj(d.ruecklagen) || ids(d.ruecklagen.buchungen)) && ids(d.privat);
}

/**
 * Bring all three versions into the same form: the version from the server is as some device saved it
 * (sample data without account and person, for instance), the one here is normalized. Without this a missing
 * field versus '' counted as a change on both sides, and the default value from here silently reverted
 * changes from the other device.
 */
function normiert(d: unknown): unknown {
	if (!isObj(d)) return d;
	try {
		return hatIds(d) ? normalize(d) : d;
	} catch {
		return d;
	}
}

/**
 * Merges one value. undefined means: does not exist (there), or no longer does.
 * `feld` is the key the value is stored under, `wo` the location for the message,
 * `bereiche` whether keys here name sections (top level and scenarios).
 */
function merge3(b: unknown, l: unknown, r: unknown, feld: string, wo: string, ebene: Ebene, k: Konflikt[]): unknown {
	if (gleich(l, r)) return l;
	if (gleich(b, l)) return r;
	if (gleich(b, r)) return l;
	// Both sides changed, and not to the same thing
	if (l === undefined || r === undefined) {
		k.push({ art: 'geloescht', wo });
		return l === undefined ? r : l;
	}
	if (isObj(l) && isObj(r)) return mergeObj(isObj(b) ? b : {}, l, r, wo, ebene, k);
	if (Array.isArray(l) && Array.isArray(r)) {
		const bb = Array.isArray(b) ? b : [];
		if (mitIds(l) && mitIds(r) && mitIds(bb)) return mergeIds(bb, l, r, feld, k);
		// Fixed lists without IDs (per person): position by position
		if (l.length === r.length && (!Array.isArray(b) || b.length === l.length)) {
			return l.map((x, i) => merge3(Array.isArray(b) ? b[i] : undefined, x, r[i], feld, wo, '', k));
		}
	}
	k.push({ art: 'feld', wo });
	return l;
}

function mergeObj(b: Obj, l: Obj, r: Obj, wo: string, ebene: Ebene, k: Konflikt[]): Obj {
	const out: Obj = {};
	const bereiche = ebene === 'plan' || ebene === 'szenario';
	const keys = [...Object.keys(l), ...Object.keys(r).filter((x) => !Object.prototype.hasOwnProperty.call(l, x))];
	for (const key of keys) {
		if (key === '__proto__') continue;
		const w = bereiche && Object.prototype.hasOwnProperty.call(BEREICH, key) ? BEREICH[key] : wo;
		let bv = own(b, key),
			lv = own(l, key),
			rv = own(r, key);
		const leer = bv === undefined || lv === undefined || rv === undefined ? leerwert(ebene, key, bv) : undefined;
		if (leer !== undefined) {
			bv ??= leer;
			lv ??= leer;
			rv ??= leer;
		}
		let v = merge3(bv, lv, rv, key, w, ebene === 'szenario' && (key === 'monate' || key === 'rente' || key === 'depot') ? key : '', k);
		if (leer !== undefined && gleich(v, leer)) v = undefined;
		if (v !== undefined) out[key] = v;
	}
	return out;
}

/** Lists with IDs: order from this device, new entries from the other device after their predecessor */
function mergeIds(b: Obj[], l: Obj[], r: Obj[], feld: string, k: Konflikt[]): Obj[] {
	const byId = (xs: Obj[]) => new Map(xs.map((x) => [x.id as string, x]));
	const B = byId(b),
		L = byId(l),
		R = byId(r);
	const name = (id: string) => eintrag(feld, L.get(id) ?? R.get(id) ?? B.get(id));
	const szenario = feld === 'szenarien';
	const out: Obj[] = [];
	for (const x of l) {
		const id = x.id as string,
			bx = B.get(id),
			rx = R.get(id);
		let v: unknown;
		if (rx) v = merge3(bx, x, rx, feld, name(id), szenario ? 'szenario' : '', k);
		else if (!bx) v = x; // new on this device
		else if (gleich(bx, x)) v = undefined; // deleted on the other device, unchanged here
		else {
			k.push({ art: 'geloescht', wo: name(id) });
			v = x;
		}
		if (v !== undefined) out.push(v as Obj);
	}
	r.forEach((x, i) => {
		const id = x.id as string;
		if (L.has(id)) return;
		const bx = B.get(id);
		if (bx && gleich(bx, x)) return; // deleted here, unchanged on the other device
		if (bx) k.push({ art: 'geloescht', wo: name(id) });
		let at = 0;
		for (let j = i - 1; j >= 0; j--) {
			const p = out.findIndex((y) => y.id === r[j].id);
			if (p >= 0) {
				at = p + 1;
				break;
			}
		}
		out.splice(at, 0, x);
	});
	return out;
}

const spaeter = (a: unknown, b: unknown): unknown => {
	const t = (x: unknown) => (typeof x === 'string' ? Date.parse(x) || 0 : 0);
	return t(b) > t(a) ? b : a;
};

function eindeutig(k: Konflikt[]): Konflikt[] {
	const seen = new Set<string>();
	return k.filter((x) => {
		const key = x.art + '\u0000' + x.wo;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/**
 * Merges two versions of a plan. `base` is the last version both knew (null or
 * undefined: unknown), `local` the version on this device, `remote` the one on the server.
 * The result is a normalized plan with this device's scenario, or null if the plan was
 * emptied on the other device and nothing has been changed here since.
 */
export function mergePlan(base: unknown, local: unknown, remote: unknown): MergeErgebnis {
	const b = inhalt(normiert(base)),
		l = inhalt(normiert(local)),
		r = inhalt(normiert(remote));
	const fremd = !gleich(b, r);
	if (!l) return { data: r ? normalize(remote) : null, konflikte: [], fremd };
	if (!r) {
		// Emptied on the other device ("Alles zurücksetzen"): what has been changed here since stays
		if (b && gleich(b, l)) return { data: null, konflikte: [], fremd };
		return { data: normalize(local), konflikte: b ? [{ art: 'geloescht', wo: t`der Plan` }] : [], fremd };
	}
	const k: Konflikt[] = [];
	const out = mergeObj(b ?? {}, l, r, t`der Plan`, 'plan', k);
	let szs = Array.isArray(out.szenarien) ? (out.szenarien as Obj[]) : [];
	// Each side deleted a different scenario: a plan without a scenario is not possible, the ones from this device stay
	if (!szs.length && Array.isArray(l.szenarien) && l.szenarien.length) {
		szs = out.szenarien = l.szenarien as Obj[];
		for (const s of szs) k.push({ art: 'geloescht', wo: eintrag('szenarien', s) });
	}
	// More scenarios than allowed (both created one): keep the ones from this device
	if (szs.length > MAX_SZENARIEN) {
		const hier = new Set((Array.isArray(l.szenarien) ? (l.szenarien as Obj[]) : []).map((s) => s.id));
		let zuviel = szs.length - MAX_SZENARIEN;
		for (let i = szs.length - 1; i >= 0 && zuviel > 0; i--) {
			if (hier.has(szs[i].id)) continue;
			k.push({ art: 'zuviel', wo: eintrag('szenarien', szs[i]) });
			szs.splice(i, 1);
			zuviel--;
		}
	}
	const lo = local as Obj,
		ro = remote as Obj;
	out.aktivesSzenario = szs.some((s) => s.id === lo.aktivesSzenario) ? lo.aktivesSzenario : ro.aktivesSzenario;
	out.geaendert = spaeter(lo.geaendert, ro.geaendert);
	return { data: normalize(out), konflikte: eindeutig(k), fremd };
}

/**
 * Undo after a new version from the server: each step also receives the changes from the other device
 * and therefore only reverts what was changed on this device.
 */
export function undoNachziehen(undo: string[], base: unknown, remote: unknown): string[] {
	if (!isObj(base) || !isObj(remote)) return [];
	if (gleicherInhalt(base, remote)) return undo;
	const out: string[] = [];
	for (const s of undo) {
		try {
			const m = mergePlan(base, JSON.parse(s), remote);
			if (m.data) out.push(JSON.stringify(m.data));
		} catch {
			// unreadable step: dropped
		}
	}
	return out;
}

/** '"Miete", Grundlagen und 2 weitere' */
function liste(xs: string[]): string {
	return xs.length > 3 ? t`${xs.slice(0, 2).join(', ')} und ${xs.length - 2} weitere` : listOf(xs);
}

/** Sentences about the conflicts, with a leading space, or empty */
export function konfliktSatz(k: Konflikt[]): string {
	const wo = (art: Konflikt['art']) => k.filter((x) => x.art === art).map((x) => x.wo);
	const feld = wo('feld'),
		geloescht = wo('geloescht'),
		zuviel = wo('zuviel');
	let s = '';
	if (feld.length) s += ' ' + t`Wo beide Seiten dasselbe geändert haben, gilt die Eingabe von diesem Gerät: ${liste(feld)}.`;
	if (geloescht.length) s += ' ' + t`Gelöscht und zugleich geändert, deshalb noch da: ${liste(geloescht)}.`;
	if (zuviel.length) s += ' ' + t`Mehr als ${MAX_SZENARIEN} Szenarien gehen nicht, deshalb fehlt ${liste(zuviel)}.`;
	return s;
}
