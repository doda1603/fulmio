/**
 * Finance plan, transfers tab: the money flow of a month as streams for a Sankey diagram.
 * On the left, where the money comes from (per person, shared income, if need be savings or investment account), in the
 * middle the accounts (plus personal money per person and the savings account), on the right what it is spent on
 * (categories) and what becomes of the savings account (into the investment account, larger payments, stays).
 * Distribution works as in the cards below (`personenVerteilung`): shared costs in proportion to salaries, personal
 * ones are paid by the person, income without a person goes into the savings account. If a salary is not enough for
 * one's own share, the rest comes from savings. Every node gets as much as it passes on. Nothing is saved.
 */
import { t } from '@lingui/core/macro';
import { listOf } from '../i18n/format';
import { eur, pct } from './format';
import { EIGENES_KONTO, SPARKONTO, type Szenario } from './model';
import { anzeigeName } from './namen';
import { KAT_RUHESTAND, type Sim } from './simulate';

export type GfArt = 'person' | 'gemeinsam' | 'erspart' | 'depotQuelle' | 'konto' | 'privat' | 'spar' | 'kategorie' | 'depot' | 'zahlung' | 'bleibt';
export interface GfKnoten {
	id: string;
	name: string;
	spalte: 0 | 1 | 2;
	art: GfArt;
}
export interface GfFluss {
	von: string;
	nach: string;
	wert: number;
	/** Items behind it (for the tooltip), the largest first */
	posten: { name: string; betrag: number }[];
}
export interface Geldfluss {
	mi: number;
	knoten: GfKnoten[];
	fluesse: GfFluss[];
	/** Income of the month (as at the top of the tab) */
	einnahmen: number;
	/** flat-rate surplus and corrections below zero: they go out as a payment from the savings account */
	abzug: number;
}

/** This many categories on the right, the rest is called "Weitere" */
export const MAX_KATEGORIEN = 8;
const KLEIN = 0.005;
/* Stored names, `anzeigeName` shows them translated */
/* eslint-disable lingui/no-unlocalized-strings */
const KAT_KREDITE = 'Kredite',
	KAT_SONST = 'Sonstiges';
/* eslint-enable lingui/no-unlocalized-strings */

type Name = (w: number) => string;

/** The money flow in month `mi`; null if the month is not in the plan */
export function geldfluss(sim: Sim, sz: Szenario, mi: number, name: Name = (w) => t`Person ${w}`): Geldfluss | null {
	const r = sim.horizon.find((x) => x.mi === mi);
	if (!r) return null;
	const posten = new Map(sz.posten.map((p) => [p.id, p]));
	const kredite = new Map((sz.kredite ?? []).map((k) => [k.id, k]));
	const knoten = new Map<string, GfKnoten>();
	const fluesse = new Map<string, GfFluss>();
	const knot = (id: string, name: string, spalte: 0 | 1 | 2, art: GfArt) => (knoten.has(id) || knoten.set(id, { id, name, spalte, art }), id);
	const fluss = (von: string, nach: string, wert: number, posten?: { name: string; betrag: number }) => {
		if (wert < KLEIN) return;
		const key = `${von}→${nach}`;
		const f = fluesse.get(key) ?? { von, nach, wert: 0, posten: [] };
		f.wert += wert;
		if (posten) {
			const p = f.posten.find((x) => x.name === posten.name);
			if (p) p.betrag += posten.betrag;
			else f.posten.push({ ...posten });
		}
		fluesse.set(key, f);
	};

	// Where from: income per person, without a person together with flat-rate amounts and corrections
	const ein = { 1: 0, 2: 0, 0: r.pausch + r.korr } as Record<0 | 1 | 2, number>;
	for (const it of r.items) {
		if (it.art !== 'einnahme') continue;
		const w = person(posten.get(it.id)?.person ?? it.person);
		ein[w] += it.betrag;
	}
	const E = ein[1] + ein[2];
	const quelle = (w: 0 | 1 | 2) => (w ? knot(`p${w}`, name(w), 0, 'person') : knot('gem', t`Gemeinsame Einnahmen`, 0, 'gemeinsam'));

	// Where to: every expense not paid from the savings account, to its account and from there into its category; who pays
	const zahlt = { 1: new Map<string, number>(), 2: new Map<string, number>(), 0: new Map<string, number>() } as Record<0 | 1 | 2, Map<string, number>>;
	const plus = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
	const vomSpar: { name: string; betrag: number }[] = [];
	for (const it of r.items) {
		if (it.art !== 'ausgabe') continue;
		const p = posten.get(it.id);
		const kredit = kredite.get(it.id.split(':')[0]);
		const konto = p ? p.konto || '' : kredit ? (it.id.includes(':') ? SPARKONTO : kredit.konto || '') : '';
		if (konto === SPARKONTO) {
			vomSpar.push({ name: it.name, betrag: it.betrag });
			continue;
		}
		const w = person(p?.person ?? it.person);
		const kontoId = w && (!konto || konto === EIGENES_KONTO) ? knot(`privat${w}`, t`${name(w)} persönlich`, 1, 'privat') : knot(`k:${konto}`, konto ? anzeigeName(konto) : t`Ohne Konto`, 1, 'konto');
		// The stored name says which category it is, what is shown may be translated
		const kat = (p?.kategorie || (kredit ? KAT_KREDITE : '') || (it.auto ? KAT_RUHESTAND : '') || KAT_SONST).trim();
		fluss(kontoId, knot(`c:${kat}`, anzeigeName(kat), 2, 'kategorie'), it.betrag, { name: it.name, betrag: it.betrag });
		// Salaries share the joint costs, without a salary the shared income pays them
		if (w) plus(zahlt[w], kontoId, it.betrag);
		else if (E > KLEIN) for (const x of [1, 2] as const) plus(zahlt[x], kontoId, (it.betrag * ein[x]) / E);
		else plus(zahlt[0], kontoId, it.betrag);
	}
	for (const e of r.etappen) if (e.entnahme && +e.betrag) vomSpar.push({ name: t`Zieletappe ${e.name}`, betrag: +e.betrag });

	// Every source pays its share, the rest goes into the savings account; if not enough, the rest comes from savings
	const spar = knot('spar', anzeigeName(SPARKONTO), 1, 'spar');
	for (const w of [1, 2, 0] as const) {
		const summe = [...zahlt[w].values()].reduce((s, v) => s + v, 0);
		const hat = Math.max(0, ein[w]);
		if (summe < KLEIN && hat < KLEIN) continue;
		const f = summe > hat ? hat / summe : 1;
		for (const [k, v] of zahlt[w]) {
			fluss(quelle(w), k, v * f);
			if (f < 1) fluss(knot('erspart', t`Aus dem Ersparten`, 0, 'erspart'), k, v * (1 - f));
		}
		fluss(quelle(w), spar, hat - summe * f);
	}
	if (ein[0] < -KLEIN) vomSpar.push({ name: t`Pauschal und Korrekturen`, betrag: -ein[0] });

	// Savings account: what comes in goes into the investment account, pays for larger things or stays
	const depotRein = Math.max(0, r.depotZu);
	const depotRaus = r.depotVerkauf + Math.max(0, -r.depotZu);
	if (depotRaus >= KLEIN) fluss(knot('depotQ', t`Aus dem Depot`, 0, 'depotQuelle'), spar, depotRaus);
	const rein = [...fluesse.values()].filter((x) => x.nach === spar).reduce((s, x) => s + x.wert, 0);
	const raus = depotRein + vomSpar.reduce((s, x) => s + x.betrag, 0);
	if (raus > rein + KLEIN) fluss(knot('erspart', t`Aus dem Ersparten`, 0, 'erspart'), spar, raus - rein);
	fluss(spar, knot('depot', t`Ins Depot`, 2, 'depot'), depotRein);
	for (const z of vomSpar) fluss(spar, knot('zahlung', t`Vom Sparkonto bezahlt`, 2, 'zahlung'), z.betrag, z);
	fluss(spar, knot('bleibt', t`Bleibt auf dem Sparkonto`, 2, 'bleibt'), rein - raus);

	// On the right at most MAX_KATEGORIEN categories, the rest combined
	const kats = [...knoten.values()].filter((k) => k.art === 'kategorie');
	const wert = (id: string) => [...fluesse.values()].filter((f) => f.nach === id).reduce((s, f) => s + f.wert, 0);
	if (kats.length > MAX_KATEGORIEN) {
		const weg = new Set(kats.sort((a, b) => wert(b.id) - wert(a.id)).slice(MAX_KATEGORIEN - 1).map((k) => k.id));
		const weitere = knot('c:*', t`Weitere`, 2, 'kategorie');
		for (const f of [...fluesse.values()]) {
			if (!weg.has(f.nach)) continue;
			fluesse.delete(`${f.von}→${f.nach}`);
			for (const p of f.posten) fluss(f.von, weitere, p.betrag, p);
		}
		for (const id of weg) knoten.delete(id);
	}
	// Only nodes with streams
	const benutzt = new Set([...fluesse.values()].flatMap((f) => [f.von, f.nach]));
	for (const f of fluesse.values()) f.posten.sort((a, b) => b.betrag - a.betrag);
	return {
		mi,
		knoten: [...knoten.values()].filter((k) => benutzt.has(k.id)),
		fluesse: [...fluesse.values()],
		einnahmen: r.ein + r.pausch + r.korr,
		abzug: Math.max(0, -ein[0]),
	};
}

function person(p: string | undefined): 0 | 1 | 2 {
	return p === '1' ? 1 : p === '2' ? 2 : 0;
}

/** The month in one sentence: how much of the income goes to the accounts, stays personal and is saved */
export function geldflussSatz(g: Geldfluss): string {
	const von = (art: GfArt[]) => g.fluesse.filter((f) => art.includes(g.knoten.find((k) => k.id === f.von)?.art as GfArt));
	const nach = (fs: GfFluss[], art: GfArt) => fs.filter((f) => g.knoten.find((k) => k.id === f.nach)?.art === art).reduce((s, f) => s + f.wert, 0);
	const ein = von(['person', 'gemeinsam']);
	const summe = ein.reduce((s, f) => s + f.wert, 0);
	if (summe < 1) return t`In diesem Monat gibt es keine Einnahmen. Alles, was ausgegeben wird, kommt aus dem Ersparten.`;
	const p = (x: number) => pct(Math.round((x / summe) * 100));
	const konten = nach(ein, 'konto'), privat = nach(ein, 'privat'), spar = nach(ein, 'spar');
	const teile = [
		...(konten >= 1 ? [t`${eur(konten)} (${p(konten)}) auf die Konten für Ausgaben`] : []),
		...(privat >= 1 ? [t`${eur(privat)} bleiben persönlich`] : []),
		...(spar >= 1 ? [t`${eur(spar)} (${p(spar)}) gehen aufs Sparkonto`] : []),
	];
	let satz = teile.length ? t`Von ${eur(summe)} Einnahmen gehen ${listOf(teile)}.` : t`Von ${eur(summe)} Einnahmen gehen nichts weiter.`;
	const erspart = g.fluesse.filter((f) => f.von === 'erspart').reduce((s, f) => s + f.wert, 0);
	if (g.abzug >= 1) satz += ' ' + t`Pauschales und Korrekturen ziehen ${eur(g.abzug)} ab, sie gehen vom Sparkonto.`;
	if (erspart >= 1) satz += ' ' + t`${eur(erspart)} kommen zusätzlich aus dem Ersparten.`;
	const depot = g.fluesse.filter((f) => f.nach === 'depot').reduce((s, f) => s + f.wert, 0);
	if (depot >= 1) satz += ' ' + t`Vom Sparkonto gehen ${eur(depot)} ins Depot.`;
	return satz;
}
