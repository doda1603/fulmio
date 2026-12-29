/**
 * Finance plan: carry a change from one scenario over into others.
 *
 * The change is the difference between the scenario before and after. It breaks down into parts:
 * an item, a loan, a goal, a period for the investment account, a field of the basics, of
 * retirement, of the taxes or of the investment account, a value in a month. It is carried over field by field:
 * if only the amount of the rent changes, another scenario keeps its own start.
 * It finds entries by the ID (the copy of a scenario keeps it), otherwise by the name, if
 * that occurs exactly once there (created twice by hand); once carried over, the entry gets the ID from
 * here and belongs together from then on.
 *
 * Suggestion following "Gleiches bleibt gleich": preselected is a scenario that previously had the same
 * as here. Where it differs or is missing, the note says what is there; if selected, the
 * new value from here then applies.
 */
import { plural, t } from '@lingui/core/macro';
import { textTeile } from './aenderungen';
import { eur, monthLong, pctSatz, ymToIdx } from './format';
import { gleich } from './merge';
import { defaultRente, istTopf, renteOptionen, rhythmusLabel, SCHWANKUNG_STANDARD, type Szenario } from './model';
import { anzeigeName } from './namen';

type Obj = Record<string, unknown>;
type Liste = 'posten' | 'etappen' | 'kredite' | 'werte' | 'plaene';
type Bereich = 'grund' | 'rente' | 'steuer' | 'depot';
type MonatsFeld = 'korrektur' | 'notiz' | 'depot';

/**
 * gleich: had the same there as here before (preselected) · schon: the new value is already there ·
 * anders: something else is there · fehlt: does not exist there (would be added entirely) ·
 * doppelt: a new entry that already exists there under the same name
 */
export type Stand = 'gleich' | 'schon' | 'anders' | 'fehlt' | 'doppelt';

export interface ZielStand {
	/** ID of the other scenario */
	id: string;
	stand: Stand;
	/** What is there, for people, empty for gleich */
	hinweis: string;
	/** preselected */
	vor: boolean;
}

/** A part of the change with the state in every other scenario */
export interface Einheit {
	key: string;
	text: string;
	ziele: ZielStand[];
}

export interface Optionen {
	personName?: (w: number) => string;
}

type Ort =
	| { typ: 'feld'; bereich: Bereich; felder: string[] }
	| { typ: 'objekt'; bereich: 'steuer' | 'depot' }
	| { typ: 'monat'; mk: string; feld: MonatsFeld }
	| { typ: 'eintrag'; liste: Liste; id: string; felder: string[] | null };

interface Teil {
	key: string;
	text: string;
	ort: Ort;
}

const kopie = <T>(x: T): T => (x === undefined ? x : (JSON.parse(JSON.stringify(x)) as T));
const ohneId = (x: Obj | undefined): Obj | undefined => {
	if (!x) return x;
	const out: Obj = { ...x };
	delete out.id;
	return out;
};
const q = (s: string) => t`„${s}“`;
const kurz = (s: string, n = 28) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const monat = (ym: string) => monthLong(ymToIdx(ym));
const norm = (s: unknown) => (typeof s === 'string' ? s.trim().toLocaleLowerCase('de') : '');

/* ───────── Access ───────── */

function listeVon(s: Szenario, l: Liste): Obj[] | null {
	if (l === 'plaene') return s.depot ? (s.depot.plaene as unknown as Obj[]) : null;
	if (l === 'kredite') return (s.kredite ?? []) as unknown as Obj[];
	if (l === 'werte') return (s.werte ?? []) as unknown as Obj[];
	return s[l] as unknown as Obj[];
}

function behaelter(s: Szenario, b: Bereich): Obj | undefined {
	if (b === 'rente') return (s.rente ?? defaultRente()) as unknown as Obj;
	return s[b] as unknown as Obj | undefined;
}

/** Details per person that are missing as long as nothing is set (statutory pension): missing means off or 0 respectively */
const LEER_JE_PERSON: Record<string, unknown> = { gesetzlich: false, lang45: false, erreicht: 0 };

/** Field with an optional position: 'alter.0' is the retirement age of the first person */
function lies(o: Obj | undefined, pfad: string): unknown {
	if (!o) return undefined;
	const [k, i] = pfad.split('.');
	const v = o[k];
	if (i === undefined) return v;
	const x = Array.isArray(v) ? v[+i] : undefined;
	return x === undefined && k in LEER_JE_PERSON ? LEER_JE_PERSON[k] : x;
}

function schreib(o: Obj, pfad: string, wert: unknown): void {
	const [k, i] = pfad.split('.');
	if (i === undefined) {
		if (wert === undefined) delete o[k];
		else o[k] = kopie(wert);
		return;
	}
	if (!Array.isArray(o[k])) o[k] = [];
	(o[k] as unknown[])[+i] = kopie(wert);
}

const LEER_MONAT = { korrektur: 0, notiz: '' };
const monatsWert = (s: Szenario, mk: string, f: MonatsFeld): unknown => {
	const m = s.monate[mk] as unknown as Obj | undefined;
	return m ? m[f] ?? (f === 'depot' ? undefined : LEER_MONAT[f]) : f === 'depot' ? undefined : LEER_MONAT[f];
};

/* ───────── Texts for notes ───────── */

const GELD = new Set(['betrag', 'startkapital', 'pauschal', 'rate', 'sonder', 'schluss', 'frei', 'reserve', 'netto', 'ausgaben', 'anschlussRate', 'wert']);
const SATZ = new Set(['rendite', 'inflation', 'steigerung', 'pauschalSteigerung', 'zins', 'satz', 'teilfrei', 'anteil', 'anschlussZins', 'kosten']);
// eslint-disable-next-line lingui/no-unlocalized-strings -- names of fields
const MONATE = new Set(['start', 'ende', 'monat', 'startmonat', 'von', 'bis', 'zinsbindung', 'schlussMonat', 'verkauf']);
/** For entries, some values come with what they are */
const MIT_LABEL: Record<string, (wert: string) => string> = {
	name: (w) => t`heißt ${w}`,
	steigerung: (w) => t({ message: `Steigerung ${w}`, context: 'in a sentence' }),
	kategorie: (w) => t`Kategorie ${w}`,
	konto: (w) => t`Konto ${w}`,
	notiz: (w) => t`Notiz ${w}`,
	start: (w) => t`ab ${w}`,
	von: (w) => t`ab ${w}`,
	ende: (w) => t({ message: `bis ${w}`, context: 'end date' }),
	bis: (w) => t({ message: `bis ${w}`, context: 'end date' }),
	monat: (w) => t({ message: `bis ${w}`, context: 'due date' }),
	zins: (w) => t({ message: `Zins ${w}`, context: 'loan' }),
	rate: (w) => t({ message: `Rate ${w}`, context: 'loan' }),
	sonder: (w) => t`Sondertilgung ${w}`,
	schluss: (w) => t`Schlussrate ${w}`,
	schlussMonat: (w) => t`Schlussrate im ${w}`,
	zinsbindung: (w) => t`Zinsbindung bis ${w}`,
	anschlussZins: (w) => t`Zins danach ${w}`,
	anschlussRate: (w) => t`Rate danach ${w}`,
	wert: (w) => t({ message: `Wert ${w}`, context: 'in a sentence' }),
	verkauf: (w) => t`Verkauf im ${w}`,
	kosten: (w) => t`Kosten ${w}`,
};
const LISTEN: readonly string[] = ['posten', 'etappen', 'kredite', 'werte', 'plaene'] satisfies Liste[];

/** A value as part of a sentence: "1.400 €", "ab März 2027", "jährlich" */
function wertText(kontext: Liste | Bereich | 'monat', feld: string, v: unknown, o: Optionen): string {
	const basis = feld.split('.')[0];
	if (basis === 'aktiv') return v ? t`eingeschaltet` : t`ausgeschaltet`;
	if (basis === 'wieInflation') return v ? t`steigt wie die Inflation` : t`eigene Steigerung`;
	if (basis === 'entnahme') return v ? t`wird im Zielmonat ausgegeben` : t`wird nicht ausgegeben`;
	if (basis === 'aufsKonto') return v ? t`Auszahlung aufs Sparkonto` : t`Auszahlung direkt in den Kauf`;
	if (basis === 'istAnpassen') return v ? t`Prognose nach den Ist-Ständen` : t`Prognose ohne die Ist-Stände`;
	if (basis === 'bisLebensende') return v ? t`bis Lebensende` : t`feste Laufzeit`;
	if (basis === 'art') return v === 'einnahme' ? t`als Einnahme` : t`als Ausgabe`;
	if (basis === 'rhythmus') return rhythmusLabel(v as number);
	if (basis === 'person') return v ? o.personName?.(+(v as string)) ?? t`Person ${v as string}` : t({ message: 'gemeinsam', context: 'item' });
	if (basis === 'jahre') return plural(v as number, { one: '# Jahr', other: '# Jahre' });
	if (basis === 'alter') return t({ message: `mit ${v as number}`, context: 'age' });
	if (basis === 'gesetzlich') return v ? t`gesetzliche Rente` : t`ohne Abschläge`;
	if (basis === 'lang45') return v ? t`mit 45 Beitragsjahren` : t`ohne 45 Beitragsjahre`;
	if (basis === 'erreicht') return v ? t`${eur(v as number)} schon erreicht` : t`ohne erreichte Rente`;
	if (basis === 'notgroschen') return v ? t({ message: `Notgroschen ${eur(v as number)}`, context: 'in a sentence' }) : t`ohne Notgroschen`;
	if (basis === 'halten') return v ? t`Sparkonto wird nicht angetastet` : t`Fehlendes erst vom Sparkonto`;
	if (basis === 'schwankung') return typeof v === 'number' ? t`Schwankung ${pctSatz(v)}` : t`Schwankung ${pctSatz(SCHWANKUNG_STANDARD)} (Vorschlag)`;
	if (kontext === 'monat') {
		if (basis === 'korrektur') return v ? eur(v as number, { sign: true }) : t`keine Korrektur`;
		if (basis === 'depot') return v === undefined || v === null ? t`nach Plan` : eur(v as number);
		return v ? q(kurz(String(v))) : t`ohne Notiz`;
	}
	if (kontext === 'rente' && basis === 'ausgaben' && v === null) return t`wie in der Planung`;
	if (kontext === 'rente' && basis === 'rendite' && v === null) return t`wie in den Grundlagen`;
	if ((basis === 'ende' || basis === 'bis') && !v) return t`ohne Ende`;
	if (basis === 'zinsbindung' && !v) return t`ohne Zinsbindung`;
	if ((basis === 'schluss' || basis === 'schlussMonat') && (v === undefined || v === null)) return t`ohne Schlussrate`;
	if (basis === 'anschlussZins' && (v === undefined || v === null)) return t`ohne Anschlusszins`;
	if (basis === 'anschlussRate' && (v === undefined || v === null)) return t`Rate danach wie bisher`;
	if ((basis === 'verkauf' || basis === 'kosten') && (v === undefined || v === null)) return t`ohne Verkauf`;
	let w: string;
	if (MONATE.has(basis) && !(kontext === 'depot' && basis === 'start')) w = typeof v === 'string' && v ? monat(v) : '–';
	else if (GELD.has(basis) || (kontext === 'depot' && basis === 'start')) w = typeof v === 'number' ? eur(v) : '–';
	else if (SATZ.has(basis)) w = typeof v === 'number' ? pctSatz(v) : '–';
	else if (typeof v === 'string') w = v ? q(kurz(basis === 'kategorie' || basis === 'konto' ? anzeigeName(v) : v)) : t`leer`;
	else w = String(v);
	if (kontext === 'kredite' && basis === 'betrag') return t({ message: `Summe ${w}`, context: 'loan' });
	return (LISTEN.includes(kontext) && MIT_LABEL[basis]?.(w)) || w;
}

/** "dort 1.400 €, ab März 2027": what is in the other scenario where it differs from here */
function dort(kontext: Liste | Bereich | 'monat', felder: string[], werte: (f: string) => unknown, o: Optionen): string {
	const teile = felder.map((f) => wertText(kontext, f, werte(f), o));
	const n = 2, liste = teile.slice(0, n).join(', ') + (teile.length > n ? ' …' : '');
	return t`dort ${liste}`;
}

/* ───────── Parts of the change ───────── */

const GRUND_GRUPPEN = [['startkapital'], ['startmonat'], ['jahre', 'bisLebensende'], ['pauschal'], ['pauschalSteigerung'], ['rendite'], ['inflation'], ['istAnpassen']];
const RENTE_FELDER = ['alter.0', 'gesetzlich.0', 'netto.0', 'erreicht.0', 'lang45.0', 'alter.1', 'gesetzlich.1', 'netto.1', 'erreicht.1', 'lang45.1', 'ausgaben', 'rendite', 'reserve'];

/** Groups of fields that have changed; known ones first, new fields individually after them */
function geaenderteGruppen(a: Obj | undefined, b: Obj | undefined, bekannt: string[][]): string[][] {
	const out: string[][] = [];
	const gesehen = new Set<string>();
	for (const g of bekannt) {
		g.forEach((f) => gesehen.add(f.split('.')[0]));
		if (g.some((f) => !gleich(lies(a, f), lies(b, f)))) out.push(g);
	}
	for (const k of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
		if (!gesehen.has(k) && !gleich(a?.[k], b?.[k])) out.push([k]);
	}
	return out;
}

/** Fields of an entry that have changed (without ID) */
const geaenderteFelder = (a: Obj, b: Obj): string[] =>
	[...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== 'id' && !gleich(a[k], b[k]));

/** Pairs by ID in the order of `nachher`, deleted ones after them */
function paare(vorher: Obj[], nachher: Obj[]): [Obj | undefined, Obj | undefined][] {
	const alt = new Map(vorher.map((x) => [x.id as string, x]));
	const neu = new Set(nachher.map((x) => x.id as string));
	const out: [Obj | undefined, Obj | undefined][] = nachher.map((x) => [alt.get(x.id as string), x]);
	for (const x of vorher) if (!neu.has(x.id as string)) out.push([x, undefined]);
	return out;
}

/** An object in which only the fields `felder` have the values of `b` */
function mit(a: Obj, b: Obj | undefined, felder: string[]): Obj {
	const out = kopie(a);
	for (const f of felder) schreib(out, f, lies(b, f));
	return out;
}

function teile(V: Szenario, N: Szenario, o: Optionen): Teil[] {
	const out: Teil[] = [];
	const name = (w: number) => o.personName?.(w) ?? t`Person ${w}`;
	const T = textTeile;
	const erste = (xs: string[], sonst: string) => xs[0] ?? sonst;

	// Basics
	for (const g of geaenderteGruppen(V.grund as unknown as Obj, N.grund as unknown as Obj, GRUND_GRUPPEN)) {
		const b = mit(V.grund as unknown as Obj, N.grund as unknown as Obj, g);
		out.push({ key: 'grund:' + g.join('+'), text: erste(T.grundlagen(V.grund, b as never, !!N.depot), t`Grundlagen geändert`), ort: { typ: 'feld', bereich: 'grund', felder: g } });
	}

	// Investment account and taxes: created or removed as a whole, otherwise field by field
	if (!V.depot !== !N.depot) out.push({ key: 'depot', text: erste(T.depot(V.depot, N.depot), t`Depot geändert`), ort: { typ: 'objekt', bereich: 'depot' } });
	else if (V.depot && N.depot) {
		const a = V.depot as unknown as Obj,
			b = N.depot as unknown as Obj;
		for (const g of geaenderteGruppen(a, b, [['start'], ['rendite'], ['schwankung'], ['notgroschen'], ['halten'], ['plaene']])) {
			if (g[0] === 'plaene') continue;
			out.push({ key: 'depot:' + g.join('+'), text: erste(T.depot(V.depot, mit(a, b, g) as never), t`Depot geändert`), ort: { typ: 'feld', bereich: 'depot', felder: g } });
		}
	}
	if (!V.steuer !== !N.steuer) out.push({ key: 'steuer', text: erste(T.steuer(V.steuer, N.steuer), t`Steuern geändert`), ort: { typ: 'objekt', bereich: 'steuer' } });
	else if (V.steuer && N.steuer) {
		const a = V.steuer as unknown as Obj,
			b = N.steuer as unknown as Obj;
		for (const g of geaenderteGruppen(a, b, [['satz'], ['frei'], ['teilfrei']])) {
			out.push({ key: 'steuer:' + g.join('+'), text: erste(T.steuer(V.steuer, mit(a, b, g) as never), t`Steuern geändert`), ort: { typ: 'feld', bereich: 'steuer', felder: g } });
		}
	}
	// Periods for the investment account, only if the investment account exists before and after (else part of the whole)
	if (V.depot && N.depot) {
		for (const [a, b] of paare(V.depot.plaene as unknown as Obj[], N.depot.plaene as unknown as Obj[])) {
			if (a && b && gleich(a, b)) continue;
			const id = (b ?? a)!.id as string;
			out.push({
				key: 'plaene:' + id,
				text: erste(T.depotPlaene(a ? [a as never] : [], b ? [b as never] : []), t`Zeitraum fürs Depot geändert`),
				ort: { typ: 'eintrag', liste: 'plaene', id, felder: a && b ? geaenderteFelder(a, b) : null },
			});
		}
	}

	// Items, goals, loans
	const listen: [Liste, (a: never, b: never) => string | null, (name: string) => string][] = [
		['posten', T.posten as never, (n) => t`Posten „${n}“ geändert`],
		['etappen', T.etappe as never, (n) => t`Zieletappe „${n}“ geändert`],
		['kredite', T.kredit as never, (n) => t`Kredit „${n}“ geändert`],
		['werte', T.vermoegenswert as never, (n) => t`Vermögenswert „${n}“ geändert`],
	];
	for (const [l, text, sonst] of listen) {
		for (const [a, b] of paare(listeVon(V, l) ?? [], listeVon(N, l) ?? [])) {
			if (a && b && gleich(a, b)) continue;
			const id = (b ?? a)!.id as string;
			const nm = ((b ?? a)!.name as string) || '';
			out.push({
				key: `${l}:${id}`,
				text: text(a as never, b as never) ?? sonst(nm),
				ort: { typ: 'eintrag', liste: l, id, felder: a && b ? geaenderteFelder(a, b) : null },
			});
		}
	}

	// Month by month: each value of a month individually
	const mks = [...new Set([...Object.keys(V.monate), ...Object.keys(N.monate)])].sort();
	for (const mk of mks) {
		for (const f of ['korrektur', 'depot', 'notiz'] as MonatsFeld[]) {
			const x = monatsWert(V, mk, f),
				y = monatsWert(N, mk, f);
			if (gleich(x, y)) continue;
			const a = { ...LEER_MONAT, ...(V.monate[mk] ?? {}) } as Obj;
			const b = mit(a, { ...LEER_MONAT, ...(N.monate[mk] ?? {}) }, [f]);
			out.push({ key: `monat:${mk}:${f}`, text: erste(T.monate({ [mk]: a as never }, { [mk]: b as never }), t`${monat(mk)} geändert`), ort: { typ: 'monat', mk, feld: f } });
		}
	}

	// Retirement per scenario
	const ra = (V.rente ?? defaultRente()) as unknown as Obj,
		rb = (N.rente ?? defaultRente()) as unknown as Obj;
	for (const g of geaenderteGruppen(ra, rb, RENTE_FELDER.map((f) => [f]))) {
		out.push({ key: 'rente:' + g.join('+'), text: erste(T.ruhestand(ra as never, mit(ra, rb, g) as never, name), t`Ruhestand geändert`), ort: { typ: 'feld', bereich: 'rente', felder: g } });
	}
	return out;
}

/* ───────── State in another scenario ───────── */

/** The entry in the other scenario: by the ID, otherwise by a unique name */
function gegenstueck(l: Liste, id: string, V: Szenario, N: Szenario, Z: Szenario): { e: Obj; perName: boolean } | null {
	const liste = listeVon(Z, l);
	if (!liste) return null;
	const direkt = liste.find((x) => x.id === id);
	if (direkt) return { e: direkt, perName: false };
	if (l === 'plaene') return null;
	const quelle = [...(listeVon(V, l) ?? []), ...(listeVon(N, l) ?? [])];
	const ids = new Set(quelle.map((x) => x.id as string));
	const eigen = quelle.filter((x) => x.id === id);
	for (const e of eigen) {
		if (l === 'posten' && istTopf(e as never)) return null; // Pots are tied to bookings, never rename
		const nm = norm(e.name);
		if (!nm) continue;
		// The name has to be unique here and occur exactly once there, on an entry that does not exist here
		if (quelle.some((x) => x.id !== id && norm(x.name) === nm)) return null;
		const treffer = liste.filter((x) => !ids.has(x.id as string) && norm(x.name) === nm && (l !== 'posten' || (x.art === e.art && !istTopf(x as never))));
		if (treffer.length === 1) return { e: treffer[0], perName: true };
	}
	return null;
}

const fehltDort = (l: Liste): string => (l === 'plaene' ? t`dort ohne Depot` : t`fehlt dort`);

function stand({ ort }: Teil, V: Szenario, N: Szenario, Z: Szenario, o: Optionen): { stand: Stand; hinweis: string } {
	if (ort.typ === 'feld') {
		const c = behaelter(Z, ort.bereich);
		if (!c) return { stand: 'fehlt', hinweis: ort.bereich === 'steuer' ? t`dort ohne Steuern` : t`dort ohne Depot` };
		const a = behaelter(V, ort.bereich),
			b = behaelter(N, ort.bereich);
		if (ort.felder.every((f) => gleich(lies(c, f), lies(b, f)))) return { stand: 'schon', hinweis: t`schon so` };
		const anders = ort.felder.filter((f) => !gleich(lies(c, f), lies(a, f)) && !gleich(lies(c, f), lies(b, f)));
		if (!anders.length) return { stand: 'gleich', hinweis: '' };
		// Period: one sentence for years and "bis Lebensende"
		if (ort.bereich === 'grund' && ort.felder.includes('bisLebensende')) {
			return { stand: 'anders', hinweis: dort('grund', [c.bisLebensende ? 'bisLebensende' : 'jahre'], (f) => c[f], o) };
		}
		return { stand: 'anders', hinweis: dort(ort.bereich, anders, (f) => lies(c, f), o) };
	}
	if (ort.typ === 'objekt') {
		const c = Z[ort.bereich],
			a = V[ort.bereich],
			b = N[ort.bereich];
		if (gleich(c, b)) return { stand: 'schon', hinweis: t`schon so` };
		if (gleich(c, a)) return { stand: 'gleich', hinweis: '' };
		return { stand: 'anders', hinweis: b ? t`dort schon mit eigenen Werten` : t`dort mit eigenen Werten` };
	}
	if (ort.typ === 'monat') {
		const c = monatsWert(Z, ort.mk, ort.feld);
		if (gleich(c, monatsWert(N, ort.mk, ort.feld))) return { stand: 'schon', hinweis: t`schon so` };
		if (gleich(c, monatsWert(V, ort.mk, ort.feld))) return { stand: 'gleich', hinweis: '' };
		return { stand: 'anders', hinweis: dort('monat', [ort.feld], () => c, o) };
	}
	const a = (listeVon(V, ort.liste) ?? []).find((x) => x.id === ort.id);
	const b = (listeVon(N, ort.liste) ?? []).find((x) => x.id === ort.id);
	const g = gegenstueck(ort.liste, ort.id, V, N, Z);
	if (!listeVon(Z, ort.liste)) return b ? { stand: 'fehlt', hinweis: fehltDort(ort.liste) } : { stand: 'schon', hinweis: t`schon so` };
	if (!a && b) {
		// new here
		if (!g) return { stand: 'gleich', hinweis: '' };
		if (gleich(ohneId(g.e), ohneId(b))) return { stand: 'schon', hinweis: t`schon so` };
		if (g.perName) return { stand: 'doppelt', hinweis: t`dort gibt es schon „${String(g.e.name)}“` };
		return { stand: 'anders', hinweis: dort(ort.liste, geaenderteFelder(b, g.e), (f) => g.e[f], o) };
	}
	if (a && !b) {
		// deleted here
		if (!g) return { stand: 'schon', hinweis: t`schon weg` };
		if (gleich(ohneId(g.e), ohneId(a))) return { stand: 'gleich', hinweis: '' };
		return { stand: 'anders', hinweis: dort(ort.liste, geaenderteFelder(a, g.e), (f) => g.e[f], o) };
	}
	if (!a || !b) return { stand: 'schon', hinweis: t`schon so` };
	if (!g) return { stand: 'fehlt', hinweis: fehltDort(ort.liste) };
	const felder = ort.felder ?? geaenderteFelder(a, b);
	if (felder.every((f) => gleich(g.e[f], b[f]))) return { stand: 'schon', hinweis: t`schon so` };
	const anders = felder.filter((f) => !gleich(g.e[f], a[f]) && !gleich(g.e[f], b[f]));
	if (!anders.length) return { stand: 'gleich', hinweis: '' };
	return { stand: 'anders', hinweis: dort(ort.liste, anders, (f) => g.e[f], o) };
}

/**
 * What has changed from `vorher` to `nachher`, in parts, and how each part stands in the scenarios
 * `andere`. Name, color and ID of the scenario don't count.
 */
export function vorschlag(vorher: Szenario, nachher: Szenario, andere: Szenario[], o: Optionen = {}): Einheit[] {
	return teile(vorher, nachher, o).map((t) => ({
		key: t.key,
		text: t.text,
		ziele: andere.map((z) => {
			const s = stand(t, vorher, nachher, z, o);
			return { id: z.id, ...s, vor: s.stand === 'gleich' };
		}),
	}));
}

/* ───────── Carrying over ───────── */

/** Put an entry at the place where it is in `nach`: behind its predecessor */
function einfuegen(ziel: Obj[], x: Obj, nach: Obj[]): void {
	const i = nach.findIndex((y) => y.id === x.id);
	for (let j = i - 1; j >= 0; j--) {
		const p = ziel.findIndex((y) => y.id === nach[j].id);
		if (p >= 0) {
			ziel.splice(p + 1, 0, x);
			return;
		}
	}
	if (i <= 0) ziel.unshift(x);
	else ziel.push(x);
}

function listeZumSchreiben(Z: Szenario, l: Liste): Obj[] {
	if (l === 'kredite') return (Z.kredite ??= []) as unknown as Obj[];
	if (l === 'werte') return (Z.werte ??= []) as unknown as Obj[];
	if (l === 'plaene') return Z.depot!.plaene as unknown as Obj[];
	return Z[l] as unknown as Obj[];
}

function uebertrageTeil(t: Teil, V: Szenario, N: Szenario, Z: Szenario): void {
	const ort = t.ort;
	if (ort.typ === 'feld') {
		if (ort.bereich === 'rente') Z.rente ??= defaultRente();
		const c = behaelter(Z, ort.bereich);
		// Taxes or investment account don't exist there: as they are here
		if (!c) {
			(Z as unknown as Obj)[ort.bereich] = kopie(N[ort.bereich as 'steuer' | 'depot']);
			return;
		}
		const b = behaelter(N, ort.bereich);
		for (const f of ort.felder) schreib(c, f, lies(b, f));
		if (ort.bereich === 'rente') renteOptionen(Z.rente, Z.rente); // statutory pension: whole lists, without details not at all
		return;
	}
	if (ort.typ === 'objekt') {
		const b = N[ort.bereich];
		if (b === undefined) delete Z[ort.bereich];
		else (Z as unknown as Obj)[ort.bereich] = kopie(b);
		return;
	}
	if (ort.typ === 'monat') {
		const cur = { ...LEER_MONAT, ...(Z.monate[ort.mk] ?? {}) } as Obj;
		schreib(cur, ort.feld, monatsWert(N, ort.mk, ort.feld));
		if (!cur.korrektur && !cur.notiz && cur.depot === undefined) delete Z.monate[ort.mk];
		else Z.monate[ort.mk] = cur as never;
		return;
	}
	// A period for the investment account, and there is none there: the investment account as it is here
	if (ort.liste === 'plaene' && !Z.depot) {
		if (N.depot) Z.depot = kopie(N.depot);
		return;
	}
	const a = (listeVon(V, ort.liste) ?? []).find((x) => x.id === ort.id);
	const nachListe = listeVon(N, ort.liste) ?? [];
	const b = nachListe.find((x) => x.id === ort.id);
	const g = gegenstueck(ort.liste, ort.id, V, N, Z);
	if (!b) {
		// deleted here
		const liste = listeVon(Z, ort.liste);
		if (g && liste) liste.splice(liste.indexOf(g.e), 1);
		return;
	}
	const liste = listeZumSchreiben(Z, ort.liste);
	if (!g) {
		einfuegen(liste, kopie(b), nachListe);
		return;
	}
	if (!a) {
		// new here, there under the same name: align
		liste[liste.indexOf(g.e)] = kopie(b);
		return;
	}
	for (const f of ort.felder ?? geaenderteFelder(a, b)) schreib(g.e, f, b[f]);
	g.e.id = b.id; // created by hand: belongs together from now on
}

/**
 * Carries the change from `vorher` to `nachher` over into the scenario `ziel` (changes it). `keys`
 * limits it to these parts (Einheit.key), otherwise all. What differs in the target gets the new
 * value from here; what the change does not touch stays there as it is.
 */
export function uebertragen(ziel: Szenario, vorher: Szenario, nachher: Szenario, keys?: Iterable<string>): void {
	const nur = keys ? new Set(keys) : null;
	for (const t of teile(vorher, nachher, {})) if (!nur || nur.has(t.key)) uebertrageTeil(t, vorher, nachher, ziel);
}
