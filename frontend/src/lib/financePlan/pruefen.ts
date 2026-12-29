/**
 * Finance plan: "Plan prüfen" (overview). Checks the scenario shown for assumptions that are easy to miss and
 * gives for each check a traffic light (red: the plan does not work like this, yellow: look closer, green: fine),
 * a sentence and where a button leads. It judges the plan, not investments: high returns are called "optimistisch",
 * not "falsch". Anyone who wants an assumption that way on purpose hides it ("Passt so", per scenario and device,
 * sitzung.ts).
 */
import { eur, monthLong, NF0, NF1, pctSatz, ymToIdx } from './format';
import type { FinanzDaten, Szenario } from './model';
import { laufendProMonat } from './planung';
import type { EtappenErgebnis, RenteErgebnis, Sim } from './simulate';

export type Ampel = 'rot' | 'gelb' | 'gruen';
export type PruefZiel = 'monate' | 'inflation' | 'rendite' | 'steuer' | 'etappe-add' | 'depot' | 'etappen' | 'rente' | 'ohne-konto' | 'abschluss' | 'planung';

export interface Pruefung {
	id: string;
	ampel: Ampel;
	titel: string;
	satz: string;
	/** where the button leads; `mi` for "Monat für Monat" */
	ziel?: { art: PruefZiel; text: string; mi?: number };
}

export interface PruefEingabe {
	sim: Sim;
	/** retirement as recompute has calculated it; null without one or if it lies after the end of the plan */
	rente: RenteErgebnis | null;
	etappen: EtappenErgebnis[];
	data: Pick<FinanzDaten, 'ist' | 'istDepot'>;
	/** current month */
	heute: number;
	name: (w: number) => string;
}

/** From this many percent a return counts as optimistic: savings account (with investment account), capital without one, investment account, retirement */
export const GRENZEN = { sparkonto: 4, kapital: 6, depot: 8, ruhestand: 6 };
/** life expectancy below this: yellow */
export const LEBEN_MIN = 85;
const q = (s: string) => `„${s}“`;
const liste = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} und ${xs[xs.length - 1]}`);
const kurzListe = (xs: string[], n = 3) => liste(xs.length > n ? [...xs.slice(0, n), `${xs.length - n} weitere`] : xs);
const RANG: Record<Ampel, number> = { rot: 0, gelb: 1, gruen: 2 };

/** All checks, red first; checks that do not count for this plan are missing */
export function planPruefen(e: PruefEingabe): Pruefung[] {
	const { sim, heute } = e;
	const sz: Szenario = sim.sz, g = sz.grund, rows = sim.horizon;
	const out: Pruefung[] = [];
	const ab = Math.max(sim.start, heute);
	const infl = +g.inflation || 0;
	const aktiv = sz.posten.filter((p) => p.aktiv);

	// capital below zero
	const minus = rows.find((r) => r.saldo < -0.5);
	if (minus) {
		const tief = rows.reduce((m, r) => (r.saldo < m.saldo ? r : m), minus);
		out.push({ id: 'minus', ampel: 'rot', titel: 'Das Kapital rutscht ins Minus', satz: `Ab ${monthLong(minus.mi)} ist das Kapital im Minus, am tiefsten mit ${eur(tief.saldo)} im ${monthLong(tief.mi)}.`, ziel: { art: 'monate', text: 'Monat für Monat ansehen', mi: minus.mi } });
	} else out.push({ id: 'minus', ampel: 'gruen', titel: 'Kapital immer im Plus', satz: '' });

	// Emergency fund: the savings account over the next two years against the running expenses
	const ausgaben = laufendProMonat(aktiv.filter((p) => p.art === 'ausgabe'), ab, infl, sim.rp);
	const bald = rows.filter((r) => r.mi >= ab && r.mi < ab + 24 && !r.ruhe);
	if (ausgaben >= 1 && bald.length) {
		const tief = bald.reduce((m, r) => (r.spar < m.spar ? r : m), bald[0]);
		const monate = tief.spar / ausgaben;
		const ziel = sz.depot ? { art: 'depot' as const, text: 'Notgroschen beim Depot festlegen' } : { art: 'etappe-add' as const, text: 'Notgroschen als Zieletappe anlegen' };
		if (tief.spar >= -0.5 && monate < 1) out.push({ id: 'notgroschen', ampel: 'rot', titel: 'Kein Notgroschen', satz: `Das Sparkonto fällt im ${monthLong(tief.mi)} auf ${eur(tief.spar)}, weniger als eine Monatsausgabe (${eur(ausgaben)}). Eine Reparatur oder ein Ausfall wäre dann nicht gedeckt.`, ziel });
		else if (tief.spar >= -0.5 && monate < 3) out.push({ id: 'notgroschen', ampel: 'gelb', titel: 'Knapper Notgroschen', satz: `Im ${monthLong(tief.mi)} liegen nur ${NF1.format(monate)} Monatsausgaben auf dem Sparkonto (${eur(tief.spar)}). Üblich als Notgroschen sind drei bis sechs.`, ziel });
		else if (tief.spar >= -0.5) out.push({ id: 'notgroschen', ampel: 'gruen', titel: 'Notgroschen da', satz: '' });
	}

	// Inflation
	if (infl <= 0) out.push({ id: 'inflation', ampel: 'gelb', titel: 'Ohne Inflation gerechnet', satz: 'Ohne Inflation steigen weder Preise noch Ausgaben im Ruhestand. Beträge in 20 Jahren wirken dann größer, als sie sind.', ziel: { art: 'inflation', text: 'Inflation eintragen' } });
	else out.push({ id: 'inflation', ampel: 'gruen', titel: `Inflation ${pctSatz(infl)}`, satz: '' });

	// Returns
	const hoch: string[] = [];
	const rs = +g.rendite || 0;
	if (sz.depot ? rs > GRENZEN.sparkonto : rs > GRENZEN.kapital) hoch.push(`${pctSatz(rs)} auf ${sz.depot ? 'dem Sparkonto' : 'dem Kapital'}`);
	if (sz.depot && sz.depot.rendite > GRENZEN.depot) hoch.push(`${pctSatz(sz.depot.rendite)} im Depot`);
	if (sim.rp && sz.rente?.rendite !== null && sz.rente?.rendite !== undefined && sz.rente.rendite > GRENZEN.ruhestand) hoch.push(`${pctSatz(sz.rente.rendite)} im Ruhestand`);
	if (hoch.length) out.push({ id: 'rendite', ampel: 'gelb', titel: 'Optimistische Rendite', satz: `Der Plan rechnet mit ${liste(hoch)} im Jahr. Das ist eher hoch angesetzt; „Worauf es ankommt“ zeigt, wie stark das Ergebnis daran hängt.`, ziel: { art: 'rendite', text: 'Rendite ansehen' } });
	else out.push({ id: 'rendite', ampel: 'gruen', titel: 'Rendite vorsichtig', satz: '' });

	// Expenses that never rise (only if there is inflation and the plan is long)
	if (infl > 0 && sim.n > 60) {
		// What ends within two years anyway does not count
		const regel = aktiv.filter((p) => p.art === 'ausgabe' && +p.rhythmus >= 1 && (!p.ende || ymToIdx(p.ende) >= ab + 24));
		const fest = regel.filter((p) => !p.wieInflation && !(+p.steigerung > 0));
		const monat = (xs: typeof regel) => xs.reduce((s, p) => s + p.betrag / +p.rhythmus, 0);
		const anteil = monat(regel) > 0 ? monat(fest) / monat(regel) : 0;
		if (anteil > 0.3) out.push({ id: 'steigerung', ampel: 'gelb', titel: 'Ausgaben steigen nie', satz: `${fest.length === 1 ? 'Eine regelmäßige Ausgabe steigt' : `${fest.length} regelmäßige Ausgaben steigen`} nie, zusammen ${eur(monat(fest))} im Monat (${NF0.format(anteil * 100)} % der Ausgaben): ${kurzListe(fest.sort((a, b) => b.betrag / +b.rhythmus - a.betrag / +a.rhythmus).map((p) => p.name))}. Mit „wie Inflation“ wachsen sie mit.`, ziel: { art: 'planung', text: 'In der Planung ansehen' } });
		else out.push({ id: 'steigerung', ampel: 'gruen', titel: 'Ausgaben steigen mit', satz: '' });
	}

	// Accounts: only if the plan uses accounts at all
	if (aktiv.some((p) => p.art === 'ausgabe' && p.konto)) {
		const ohne = aktiv.filter((p) => p.art === 'ausgabe' && !p.konto && !p.person);
		if (ohne.length) out.push({ id: 'konto', ampel: 'gelb', titel: 'Ausgaben ohne Konto', satz: `${ohne.length === 1 ? 'Eine gemeinsame Ausgabe hat' : `${ohne.length} gemeinsame Ausgaben haben`} kein Konto: ${kurzListe(ohne.map((p) => p.name))}. In den Überweisungen stehen sie unter „Ohne Konto“.`, ziel: { art: 'ohne-konto', text: 'Ohne Konto zeigen' } });
		else out.push({ id: 'konto', ampel: 'gruen', titel: 'Alle Ausgaben mit Konto', satz: '' });
	}

	// Actual balances
	const gueltig = (o: Record<string, unknown> | undefined, mk: string) => !!o && o[mk] !== '' && o[mk] !== null && o[mk] !== undefined && isFinite(+(o[mk] as number));
	const istMonate = [...new Set([...Object.keys(e.data.ist ?? {}), ...Object.keys(e.data.istDepot ?? {})])]
		.filter((mk) => gueltig(e.data.ist as Record<string, unknown>, mk) || gueltig(e.data.istDepot as Record<string, unknown> | undefined, mk))
		.sort();
	const letzter = istMonate.length ? istMonate[istMonate.length - 1] : null;
	if (letzter) {
		const [y, m] = letzter.split('-').map(Number), mi = y * 12 + m - 1, her = heute - 1 - mi;
		if (her > 2) out.push({ id: 'ist', ampel: 'gelb', titel: 'Ist-Stand veraltet', satz: `Der letzte Ist-Stand ist von ${monthLong(mi)}, seitdem sind ${her} Monate vergangen. Mit dem Monatsabschluss bleibt der Plan nah an der Wirklichkeit.`, ziel: { art: 'abschluss', text: 'Monat abschließen' } });
		else out.push({ id: 'ist', ampel: 'gruen', titel: `Ist-Stand aktuell (${monthLong(mi)})`, satz: '' });
	} else if (heute - sim.start >= 3)
		out.push({ id: 'ist', ampel: 'gelb', titel: 'Noch kein Ist-Stand', satz: `Der Plan läuft seit ${monthLong(sim.start)}, eingetragen ist noch kein Kontostand. Ohne Ist-Stände merkt der Plan nicht, wenn es anders läuft.`, ziel: { art: 'abschluss', text: 'Monat abschließen' } });

	// Retirement
	if (!sim.rp) {
		if (sim.n >= 15 * 12) out.push({ id: 'ruhestand', ampel: 'gelb', titel: 'Ruhestand nicht geplant', satz: 'Ohne Geburtsmonate rechnet der Plan keinen Ruhestand: Gehälter laufen einfach weiter, eine Rente gibt es nicht.', ziel: { art: 'rente', text: 'Ruhestand planen' } });
	} else if (e.rente) {
		const R = e.rente;
		if (!R.ok) out.push({ id: 'ruhestand', ampel: 'rot', titel: 'Das Geld im Ruhestand reicht nicht', satz: `Zum Rentenbeginn fehlen ${eur(-R.puffer)}${R.knappMi !== null ? `, ohne Änderung reicht es nur bis ${monthLong(R.knappMi - 1)}` : ''}. „Vom Ziel aus rechnen“ zeigt, was dafür reicht.`, ziel: { art: 'rente', text: 'Zum Ruhestand' } });
		else out.push({ id: 'ruhestand', ampel: 'gruen', titel: 'Ruhestand reicht', satz: '' });
		const kurz = sim.rp.pers.filter((x) => x.bis < LEBEN_MIN);
		if (kurz.length) out.push({ id: 'leben', ampel: 'gelb', titel: 'Kurze Lebenserwartung', satz: `Der Plan rechnet für ${liste(kurz.map((x) => `${e.name(x.w)} bis ${x.bis}`))}. Wer länger lebt, braucht länger Geld; mit ein paar Jahren mehr ist der Plan auf der sicheren Seite.`, ziel: { art: 'rente', text: 'Lebenserwartung ansehen' } });
	}

	// goals still to come
	const verfehlt = e.etappen.filter((x) => !x.auto && !x.ok && x.t >= heute);
	if (verfehlt.length) out.push({ id: 'etappen', ampel: 'gelb', titel: verfehlt.length === 1 ? 'Eine Zieletappe verfehlt' : `${verfehlt.length} Zieletappen verfehlt`, satz: `${liste(verfehlt.slice(0, 3).map((x) => `${q(x.e.name)} (es fehlen ${eur(x.luecke ?? -(x.puffer ?? 0))})`))}${verfehlt.length > 3 ? ` und ${verfehlt.length - 3} weitere` : ''}.`, ziel: { art: 'etappen', text: 'Zu den Zieletappen' } });
	else if (e.etappen.some((x) => !x.auto && x.t >= heute)) out.push({ id: 'etappen', ampel: 'gruen', titel: 'Zieletappen auf Kurs', satz: '' });

	// Taxes: with an investment account or from 100,000 € capital with interest
	const viel = rows.some((r) => r.saldo > 100_000) && (rs > 0 || !!sz.depot);
	if (!sz.steuer && (sz.depot || viel)) out.push({ id: 'steuer', ampel: 'gelb', titel: 'Steuern nicht eingerechnet', satz: 'Steuern auf Zinsen und Gewinne sind nicht eingerechnet. Über dem Freibetrag von 1.000 € je Person im Jahr gehen gut 26 % davon ab.', ziel: { art: 'steuer', text: 'Steuern einschalten' } });
	else if (sz.steuer) out.push({ id: 'steuer', ampel: 'gruen', titel: 'Steuern eingerechnet', satz: '' });

	return out.sort((a, b) => RANG[a.ampel] - RANG[b.ampel]);
}
