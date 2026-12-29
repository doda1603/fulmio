/**
 * Finance plan: what changes the capital line, and why two scenarios drift apart. Both for
 * the chart in the overview, derived from the items of the monthly calculation, none of it is saved.
 * - `veraenderungen`: per month, what begins, ends, replaces another or occurs once, with the effect
 *   on the surplus. The yearly increases of the items don't count as a change.
 * - `unterschied`: the gap between two scenarios at a month end, broken down into causes. The causes
 *   add up to exactly the gap.
 */
import { eur } from './format';
import { teuerung, type Sim, type SimItem, type SimRow } from './simulate';

export interface Grund {
	text: string;
	/** Effect on the capital: per month or, if `einmalig`, in this month (minus = less money) */
	betrag: number;
	einmalig: boolean;
	/** amount moved when income and expense cancel out (one loan pays off others) */
	brutto?: number;
}

export interface Veraenderung {
	k: number;
	mi: number;
	/** the most important one first */
	gruende: Grund[];
	/** this much more or less is left over every month from this month on */
	proMonat: number;
	/** one-time income minus expenses in this month */
	einmalig: number;
	/** what is left over every month after the change, without one-time amounts */
	danach: number;
	gewicht: number;
}

type NameVon = (w: number | string) => string;
const person = (w: number | string) => `Person ${w}`;

/** A regular item from its first month to before `ende` (row index), amounts converted to a month */
interface Fluss {
	it: SimItem;
	kat: string;
	person: string;
	konto: string;
	kredit: boolean;
	von: number;
	ende: number;
	erster: number;
	letzter: number;
}

const vorzeichen = (it: Pick<SimItem, 'art'>) => (it.art === 'einnahme' ? 1 : -1);
const summe = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

/** Category, person and account of an item; the monthly calculation only carries ID and name */
function stammdaten(sim: Sim) {
	const posten = new Map(sim.sz.posten.map((p) => [p.id, p]));
	const kredite = new Set((sim.sz.kredite ?? []).map((k) => k.id));
	return (it: SimItem) => {
		const p = posten.get(it.id);
		const kredit = !p && kredite.has(it.id.split(':')[0]);
		return { kat: kredit ? 'Kredite' : (p?.kategorie ?? ''), person: String(p?.person || it.person || ''), konto: p?.konto ?? '', kredit };
	};
}

function fluesse(sim: Sim): Fluss[] {
	const daten = stammdaten(sim);
	const by = new Map<string, Fluss>();
	sim.rows.forEach((r, k) => {
		for (const it of r.items) {
			if (!(it.r > 0)) continue;
			const f = by.get(it.id);
			if (f) {
				f.ende = k + it.r;
				f.letzter = it.betrag / it.r;
			} else by.set(it.id, { it, ...daten(it), von: k, ende: k + it.r, erster: it.betrag / it.r, letzter: it.betrag / it.r });
		}
	});
	// The last installment of a loan is mostly just a remainder, but what drops away is the full one
	for (const f of by.values()) if (f.kredit) f.letzter = f.erster;
	return [...by.values()];
}

/* ───────── Texts ───────── */
const q = (s: string) => `„${s}“`;
const ohneGruppe = (s: string) => s.replace(/^[^:]{1,30}: /, '');
/** „A“, „A und B“, „A, B und ein weiterer Posten“, „A, B und 3 weitere“ */
function namen(xs: string[], f: (s: string) => string = (s) => s): string {
	if (xs.length > 2) return `${xs.slice(0, 2).map(f).join(', ')} und ${xs.length === 3 ? 'ein weiterer Posten' : `${xs.length - 2} weitere`}`;
	if (xs.length > 1) return `${xs.slice(0, -1).map(f).join(', ')} und ${f(xs[xs.length - 1])}`;
	return xs.length ? f(xs[0]) : '';
}

/** Common start of two names in whole words: "Gehalt 1 neu" and "Gehalt 1 ab August" gives "Gehalt 1" */
export function stamm(a: string, b: string): string {
	const x = a.split(' '),
		y = b.split(' ');
	let n = 0;
	while (n < x.length && n < y.length && x[n] === y[n]) n++;
	const s = x.slice(0, n).join(' ').replace(/[\s,(:-]+$/, '');
	return ohneGruppe(x.slice(0, n).join(' ') + ' ').trim().replace(/:$/, '').length >= 5 && !x.slice(0, n).join(' ').endsWith(':') ? s : '';
}

/** Old and new items that belong together, as one reason */
function abloesung(alt: Fluss[], neu: Fluss[]): Grund {
	const v = vorzeichen((neu[0] ?? alt[0]).it);
	alt.sort((x, y) => y.letzter - x.letzter);
	neu.sort((x, y) => y.erster - x.erster);
	const a = summe(alt, (f) => f.letzter),
		b = summe(neu, (f) => f.erster);
	const an = alt.map((f) => f.it.name),
		nn = neu.map((f) => f.it.name);
	let text: string;
	if (!alt.length) text = `${liste(nn)} ${nn.length > 1 ? 'beginnen' : 'beginnt'}`;
	else if (!neu.length) text = `${liste(an)} ${an.length > 1 ? 'enden' : 'endet'}`;
	else {
		const s = alt.length === 1 && neu.length === 1 ? stamm(an[0], nn[0]) : '';
		if (s && Math.abs(b - a) < 1) text = `${s} bleibt bei ${eur(b)}`;
		else if (s) text = `${s} ${b > a ? 'steigt' : 'sinkt'} von ${eur(a)} auf ${eur(b)}`;
		else text = `${liste(nn)} statt ${liste(an)}`;
	}
	return { text, betrag: v * (b - a), einmalig: false };
}

/** Names with a common prefix mention it only once: "Kind: Essen, Windeln und 4 weitere" */
function liste(xs: string[]): string {
	const g = xs[0]?.match(/^([^:]{1,30}): /)?.[1];
	if (xs.length > 1 && g && xs.every((x) => x.startsWith(`${g}: `))) return `${g}: ${namen(xs.map(ohneGruppe))}`;
	return namen(xs);
}

/** What ends and begins in a month, combined into reasons */
function regelmaessig(enden: Fluss[], starten: Fluss[]): Grund[] {
	const out: Grund[] = [];
	const alt = new Set(enden),
		neu = new Set(starten);
	const nimm = (a: Fluss[], n: Fluss[]) => {
		for (const f of a) alt.delete(f);
		for (const f of n) neu.delete(f);
		out.push(abloesung(a, n));
	};
	// A person's incomes replace one another (salary, parental allowance, pension), loans likewise
	const gruppen = [...new Set([...enden, ...starten].filter((f) => f.it.art === 'einnahme' && f.person).map((f) => f.person))];
	for (const p of gruppen) {
		const passt = (f: Fluss) => f.it.art === 'einnahme' && f.person === p;
		const a = [...alt].filter(passt),
			n = [...neu].filter(passt);
		if (a.length && n.length) nimm(a, n);
	}
	const ka = [...alt].filter((f) => f.kredit),
		kn = [...neu].filter((f) => f.kredit);
	if (ka.length && kn.length) nimm(ka, kn);
	// Items with the same start of the name ("Urlaubskasse" and "Urlaubskasse ab 2029")
	for (const a of [...alt]) {
		let best: Fluss | null = null,
			laenge = 0;
		for (const n of neu) {
			if (n.it.art !== a.it.art || n.kat !== a.kat || n.person !== a.person) continue;
			const l = stamm(a.it.name, n.it.name).length;
			if (l > laenge) {
				best = n;
				laenge = l;
			}
		}
		if (best) nimm([a], [best]);
	}
	// The rest individually, from three items of the same category on together
	for (const [rest, alte] of [[alt, true], [neu, false]] as const) {
		const je = new Map<string, Fluss[]>();
		for (const f of rest) {
			const key = `${f.it.art}|${f.kat || f.it.id}`;
			je.set(key, [...(je.get(key) ?? []), f]);
		}
		for (const fs of je.values()) {
			for (const g of fs.length >= 3 ? [fs] : fs.map((f) => [f])) out.push(alte ? abloesung(g, []) : abloesung([], g));
		}
	}
	return out;
}

/** One-time things in a month: items, final payments, payouts, withdrawals for goals, corrections */
function einmaliges(r: SimRow): { gruende: Grund[]; brutto: number } {
	const gruende: Grund[] = [];
	const items = r.items.filter((i) => i.r === 0);
	const schluss = items.filter((i) => i.id.endsWith(':schluss')),
		aus = items.filter((i) => i.id.endsWith(':auszahlung'));
	const rest = new Set(items);
	if (schluss.length && aus.length) {
		// A new loan pays the final payments of the old ones
		const n = (xs: SimItem[]) => namen(xs.map((i) => i.name.replace(/^(Schlussrate|Auszahlung) /, '')), q);
		gruende.push({ text: `${n(aus)} ${aus.length > 1 ? 'lösen' : 'löst'} ${n(schluss)} ab`, betrag: summe(aus, (i) => i.betrag) - summe(schluss, (i) => i.betrag), einmalig: true, brutto: summe(aus, (i) => i.betrag) });
		for (const i of [...schluss, ...aus]) rest.delete(i);
	}
	for (const i of rest) gruende.push({ text: i.name, betrag: vorzeichen(i) * i.betrag, einmalig: true });
	for (const e of r.etappen) if (e.entnahme && e.betrag) gruende.push({ text: `Zieletappe ${q(e.name)}`, betrag: -e.betrag, einmalig: true });
	if (r.korr) gruende.push({ text: r.notiz ? `Korrektur: ${r.notiz}` : 'Korrektur', betrag: r.korr, einmalig: true });
	return { gruende, brutto: Math.max(0, ...items.map((i) => i.betrag)) };
}

/** This is how much a reason counts for the order: what takes effect every month counts like two years of it */
const gewichtVon = (g: Grund) => Math.max(Math.abs(g.betrag) * (g.einmalig ? 1 : 24), (g.brutto ?? 0) / 2);

const gemerkt = new WeakMap<Sim, Veraenderung[]>();

/** All notable changes of a plan, in order */
export function veraenderungen(sim: Sim): Veraenderung[] {
	const da = gemerkt.get(sim);
	if (da) return da;
	// In today's money: calculated with the amounts that flow, divided by the inflation of the month in which they change.
	// Otherwise an unchanged salary would "drop" by the inflation from one month to the next
	const fs = fluesse(sim.nominal ?? sim);
	const wert = (mi: number) => (sim.nominal ? 1 / teuerung(sim, mi) : 1);
	const von = new Map<number, Fluss[]>(),
		bis = new Map<number, Fluss[]>();
	const dazu = (m: Map<number, Fluss[]>, k: number, f: Fluss) => m.set(k, [...(m.get(k) ?? []), f]);
	for (const f of fs) {
		if (f.von > 0) dazu(von, f.von, f);
		if (f.ende < sim.rows.length) dazu(bis, f.ende, f);
	}
	const out: Veraenderung[] = [];
	sim.rows.forEach((r, k) => {
		const f = wert(r.mi), dann = (xs: Fluss[] | undefined) => (f === 1 ? (xs ?? []) : (xs ?? []).map((x) => ({ ...x, erster: x.erster * f, letzter: x.letzter * f })));
		const regel = regelmaessig(dann(bis.get(k)), dann(von.get(k)));
		const einmal = einmaliges(r);
		const proMonat = summe(regel, (g) => g.betrag),
			einmalig = summe(einmal.gruende, (g) => g.betrag);
		if (Math.abs(proMonat) < 25 && Math.abs(einmalig) < 100 && einmal.brutto < 1000 && !regel.some((g) => Math.abs(g.betrag) >= 100)) return;
		// If one loan replaces another, hardly any money moves, but it is still important
		const gruende = [...regel, ...einmal.gruende].filter((g) => Math.abs(g.betrag) >= 1 || g.brutto).sort((a, b) => gewichtVon(b) - gewichtVon(a));
		if (!gruende.length) return;
		const danach = r.pausch + summe(r.items.filter((i) => i.r === 1), (i) => vorzeichen(i) * i.betrag) + f * summe(fs.filter((x) => x.it.r > 1 && x.von <= k && k < x.ende), (x) => vorzeichen(x.it) * x.letzter);
		out.push({ k, mi: r.mi, gruende, proMonat, einmalig, danach, gewicht: Math.abs(proMonat) * 24 + Math.max(Math.abs(einmalig), einmal.brutto / 2) });
	});
	gemerkt.set(sim, out);
	return out;
}

/** The last change up to and including month `k` that takes effect every month: it explains why the line runs as it does */
export function zuletzt(v: Veraenderung[], k: number): Veraenderung | null {
	let out: Veraenderung | null = null;
	for (const x of v) {
		if (x.k > k) break;
		if (Math.abs(x.proMonat) >= 25) out = x;
	}
	return out;
}

/** The most important changes that have room next to each other in the chart, in order. What barely matters compared
    with the biggest one does not fill a gap: otherwise 50 € would stand next to a lost salary */
export function auswahl(v: Veraenderung[], x: (k: number) => number, abstand: number, max: number): Veraenderung[] {
	const out: Veraenderung[] = [];
	const reihe = [...v].sort((a, b) => b.gewicht - a.gewicht);
	for (const c of reihe) {
		if (out.length >= max || c.gewicht < reihe[0].gewicht * 0.04) break;
		if (out.every((o) => Math.abs(x(o.k) - x(c.k)) >= abstand)) out.push(c);
	}
	return out.sort((a, b) => a.k - b.k);
}

/** Does this change occur in `andere` in the same way? Then it explains no difference */
export const auchIn = (c: Veraenderung, andere: Veraenderung[]): boolean =>
	andere.some((o) => o.mi === c.mi && Math.abs(o.proMonat - c.proMonat) < 1 && Math.abs(o.einmalig - c.einmalig) < 1 && o.gruende[0].text === c.gruende[0].text);

/* ───────── Comparison of two scenarios ───────── */
export interface Ursache {
	/** Category, item or person; "ohne …" if it does not exist at all in the second scenario */
	name: string;
	/** this much more (plus) or less the second scenario has because of it */
	betrag: number;
	/** the items behind it, the biggest first, at most two */
	teile: string[];
}

export interface Unterschied {
	diff: number;
	ursachen: Ursache[];
}

/** Everything paid up to the end of month `mi`, per topic and within it per item */
function bisher(sim: Sim, mi: number, name: NameVon) {
	const daten = stammdaten(sim);
	const themen = new Map<string, Map<string, number>>();
	const plus = (thema: string, posten: string, betrag: number) => {
		if (!betrag) return;
		const m = themen.get(thema) ?? new Map<string, number>();
		themen.set(thema, m.set(posten, (m.get(posten) ?? 0) + betrag));
	};
	plus('Startkapital', '', sim.startkapital);
	let saldo = sim.startkapital;
	for (const r of sim.rows) {
		if (r.mi > mi) break;
		for (const it of r.items) {
			const d = daten(it);
			const n = d.kredit ? it.name.replace(/^(Auszahlung|Schlussrate|Sondertilgung) /, '') : it.name;
			plus(it.art === 'einnahme' && d.person ? `Einkommen ${name(d.person)}` : d.kat || n, n, vorzeichen(it) * it.betrag);
		}
		plus('Pauschaler Überschuss', '', r.pausch);
		plus('Korrekturen', '', r.korr);
		plus('Umbuchungen mit dem Rücklagenkonto', '', r.umb);
		plus('Zieletappen', '', -r.entnahme);
		plus(sim.saetze.steuer ? 'Zinsen nach Steuern' : 'Zinsen', '', r.zins - r.steuer);
		saldo = r.saldo;
	}
	return { themen, saldo };
}

/** Why does `b` have more or less than `a` at the end of month `mi`? The biggest causes first */
export function unterschied(a: Sim, b: Sim, mi: number, name: NameVon = person): Unterschied {
	if (a.nominal || b.nominal) return heutigerUnterschied(a, b, mi, name);
	const x = bisher(a, mi, name),
		y = bisher(b, mi, name);
	const diff = y.saldo - x.saldo;
	// If only one of the two computes taxes, the interest is still in one row
	if (!!a.saetze.steuer !== !!b.saetze.steuer)
		for (const s of [x, y]) {
			const z = s.themen.get('Zinsen');
			if (z) s.themen.delete('Zinsen'), s.themen.set('Zinsen nach Steuern', z);
		}
	const ursachen: Ursache[] = [];
	for (const thema of new Set([...x.themen.keys(), ...y.themen.keys()])) {
		const p = x.themen.get(thema) ?? new Map<string, number>(),
			r = y.themen.get(thema) ?? new Map<string, number>();
		const je = [...new Set([...p.keys(), ...r.keys()])].map((n) => ({ n, d: (r.get(n) ?? 0) - (p.get(n) ?? 0) })).filter((t) => Math.abs(t.d) >= 0.5);
		const betrag = summe(je, (t) => t.d);
		if (Math.abs(betrag) < 1) continue;
		const teile = je.filter((t) => t.n && t.n !== thema && Math.sign(t.d) === Math.sign(betrag)).sort((s, t) => Math.abs(t.d) - Math.abs(s.d)).map((t) => (t.n.startsWith(`${thema}: `) ? ohneGruppe(t.n) : t.n));
		// If there is only one item behind it, its name says more than the category
		const einer = je.length === 1 && !!je[0].n;
		const fehlt = p.size > 0 && (r.size === 0 || (einer && !r.has(je[0].n)));
		ursachen.push({ name: (fehlt ? 'ohne ' : '') + (einer ? je[0].n : thema), betrag, teile: einer || fehlt ? [] : teile.slice(0, 2) });
	}
	// If a scenario takes over actual balances, its capital jumps without a payment
	const rest = diff - summe(ursachen, (u) => u.betrag);
	if (Math.abs(rest) >= 5) ursachen.push({ name: 'Ist-Stände', betrag: rest, teile: [] });
	return { diff, ursachen: ursachen.sort((s, t) => Math.abs(t.betrag) - Math.abs(s.betrag)) };
}

/** In today's money: the same causes, divided by the inflation of `a`. If `b` calculates with a different inflation, its
    money is worth more or less because of that, which is a cause of its own */
function heutigerUnterschied(a: Sim, b: Sim, mi: number, name: NameVon): Unterschied {
	const u = unterschied(a.nominal ?? a, b.nominal ?? b, mi, name);
	const f = 1 / teuerung(a, mi), g = 1 / teuerung(b, mi);
	const ursachen = u.ursachen.map((x) => ({ ...x, betrag: x.betrag * f }));
	const nb = b.nominal ?? b, r = nb.rows[mi - nb.start];
	const infl = (r ? r.saldo : nb.startkapital) * (g - f);
	if (Math.abs(infl) >= 1) ursachen.push({ name: infl > 0 ? 'niedrigere Inflation' : 'höhere Inflation', betrag: infl, teile: [] });
	return { diff: u.diff * f + infl, ursachen: ursachen.sort((s, t) => Math.abs(t.betrag) - Math.abs(s.betrag)) };
}
