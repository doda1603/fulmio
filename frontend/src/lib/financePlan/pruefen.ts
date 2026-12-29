/**
 * Finance plan: "Plan prüfen" (overview). Checks the scenario shown for assumptions that are easy to miss and
 * gives for each check a traffic light (red: the plan does not work like this, yellow: look closer, green: fine),
 * a sentence and where a button leads. It judges the plan, not investments: high returns are called "optimistisch",
 * not "falsch". Anyone who wants an assumption that way on purpose hides it ("Passt so", per scenario and device,
 * sitzung.ts).
 */
import { plural, t } from '@lingui/core/macro';
import { listOf } from '../i18n/format';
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
const kurzListe = (xs: string[], n = 3) => listOf(xs.length > n ? [...xs.slice(0, n), t`${xs.length - n} weitere`] : xs);
const ohneKonto = (n: number, welche: string) => plural(n, { one: `Eine gemeinsame Ausgabe hat kein Konto: ${welche}.`, other: `# gemeinsame Ausgaben haben kein Konto: ${welche}.` });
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
		out.push({ id: 'minus', ampel: 'rot', titel: t`Das Kapital rutscht ins Minus`, satz: t`Ab ${monthLong(minus.mi)} ist das Kapital im Minus, am tiefsten mit ${eur(tief.saldo)} im ${monthLong(tief.mi)}.`, ziel: { art: 'monate', text: t`Monat für Monat ansehen`, mi: minus.mi } });
	} else out.push({ id: 'minus', ampel: 'gruen', titel: t`Kapital immer im Plus`, satz: '' });

	// Emergency fund: the savings account over the next two years against the running expenses
	const ausgaben = laufendProMonat(aktiv.filter((p) => p.art === 'ausgabe'), ab, infl, sim.rp);
	const bald = rows.filter((r) => r.mi >= ab && r.mi < ab + 24 && !r.ruhe);
	if (ausgaben >= 1 && bald.length) {
		const tief = bald.reduce((m, r) => (r.spar < m.spar ? r : m), bald[0]);
		const monate = tief.spar / ausgaben;
		const ziel = sz.depot ? { art: 'depot' as const, text: t`Notgroschen beim Depot festlegen` } : { art: 'etappe-add' as const, text: t`Notgroschen als Zieletappe anlegen` };
		if (tief.spar >= -0.5 && monate < 1) out.push({ id: 'notgroschen', ampel: 'rot', titel: t`Kein Notgroschen`, satz: t`Das Sparkonto fällt im ${monthLong(tief.mi)} auf ${eur(tief.spar)}, weniger als eine Monatsausgabe (${eur(ausgaben)}). Eine Reparatur oder ein Ausfall wäre dann nicht gedeckt.`, ziel });
		else if (tief.spar >= -0.5 && monate < 3) out.push({ id: 'notgroschen', ampel: 'gelb', titel: t`Knapper Notgroschen`, satz: t`Im ${monthLong(tief.mi)} liegen nur ${NF1.format(monate)} Monatsausgaben auf dem Sparkonto (${eur(tief.spar)}). Üblich als Notgroschen sind drei bis sechs.`, ziel });
		else if (tief.spar >= -0.5) out.push({ id: 'notgroschen', ampel: 'gruen', titel: t`Notgroschen da`, satz: '' });
	}

	// Inflation
	if (infl <= 0) out.push({ id: 'inflation', ampel: 'gelb', titel: t`Ohne Inflation gerechnet`, satz: t`Ohne Inflation steigen weder Preise noch Ausgaben im Ruhestand. Beträge in 20 Jahren wirken dann größer, als sie sind.`, ziel: { art: 'inflation', text: t`Inflation eintragen` } });
	else out.push({ id: 'inflation', ampel: 'gruen', titel: t({ message: `Inflation ${pctSatz(infl)}`, context: 'heading' }), satz: '' });

	// Returns
	const hoch: string[] = [];
	const rs = +g.rendite || 0;
	if (sz.depot ? rs > GRENZEN.sparkonto : rs > GRENZEN.kapital) hoch.push(sz.depot ? t`${pctSatz(rs)} auf dem Sparkonto` : t`${pctSatz(rs)} auf dem Kapital`);
	if (sz.depot && sz.depot.rendite > GRENZEN.depot) hoch.push(t`${pctSatz(sz.depot.rendite)} im Depot`);
	if (sim.rp && sz.rente?.rendite !== null && sz.rente?.rendite !== undefined && sz.rente.rendite > GRENZEN.ruhestand) hoch.push(t`${pctSatz(sz.rente.rendite)} im Ruhestand`);
	if (hoch.length) out.push({ id: 'rendite', ampel: 'gelb', titel: t`Optimistische Rendite`, satz: t`Der Plan rechnet mit ${listOf(hoch)} im Jahr. Das ist eher hoch angesetzt; „Worauf es ankommt“ zeigt, wie stark das Ergebnis daran hängt.`, ziel: { art: 'rendite', text: t`Rendite ansehen` } });
	else out.push({ id: 'rendite', ampel: 'gruen', titel: t`Rendite vorsichtig`, satz: '' });

	// Expenses that never rise (only if there is inflation and the plan is long)
	if (infl > 0 && sim.n > 60) {
		// What ends within two years anyway does not count
		const regel = aktiv.filter((p) => p.art === 'ausgabe' && +p.rhythmus >= 1 && (!p.ende || ymToIdx(p.ende) >= ab + 24));
		const fest = regel.filter((p) => !p.wieInflation && !(+p.steigerung > 0));
		const monat = (xs: typeof regel) => xs.reduce((s, p) => s + p.betrag / +p.rhythmus, 0);
		const anteil = monat(regel) > 0 ? monat(fest) / monat(regel) : 0;
		if (anteil > 0.3) {
			const summe = eur(monat(fest)), prozent = NF0.format(anteil * 100), welche = kurzListe(fest.sort((a, b) => b.betrag / +b.rhythmus - a.betrag / +a.rhythmus).map((p) => p.name));
			const steigen = plural(fest.length, {
				one: `Eine regelmäßige Ausgabe steigt nie, zusammen ${summe} im Monat (${prozent} % der Ausgaben): ${welche}.`,
				other: `# regelmäßige Ausgaben steigen nie, zusammen ${summe} im Monat (${prozent} % der Ausgaben): ${welche}.`,
			});
			out.push({ id: 'steigerung', ampel: 'gelb', titel: t`Ausgaben steigen nie`, satz: `${steigen} ${t`Mit „wie Inflation“ wachsen sie mit.`}`, ziel: { art: 'planung', text: t`In der Planung ansehen` } });
		}
		else out.push({ id: 'steigerung', ampel: 'gruen', titel: t`Ausgaben steigen mit`, satz: '' });
	}

	// Accounts: only if the plan uses accounts at all
	if (aktiv.some((p) => p.art === 'ausgabe' && p.konto)) {
		const ohne = aktiv.filter((p) => p.art === 'ausgabe' && !p.konto && !p.person);
		if (ohne.length) out.push({ id: 'konto', ampel: 'gelb', titel: t`Ausgaben ohne Konto`, satz: `${ohneKonto(ohne.length, kurzListe(ohne.map((p) => p.name)))} ${t`In den Überweisungen stehen sie unter „Ohne Konto“.`}`, ziel: { art: 'ohne-konto', text: t`Ohne Konto zeigen` } });
		else out.push({ id: 'konto', ampel: 'gruen', titel: t`Alle Ausgaben mit Konto`, satz: '' });
	}

	// Actual balances
	const gueltig = (o: Record<string, unknown> | undefined, mk: string) => !!o && o[mk] !== '' && o[mk] !== null && o[mk] !== undefined && isFinite(+(o[mk] as number));
	const istMonate = [...new Set([...Object.keys(e.data.ist ?? {}), ...Object.keys(e.data.istDepot ?? {})])]
		.filter((mk) => gueltig(e.data.ist as Record<string, unknown>, mk) || gueltig(e.data.istDepot as Record<string, unknown> | undefined, mk))
		.sort();
	const letzter = istMonate.length ? istMonate[istMonate.length - 1] : null;
	if (letzter) {
		const [y, m] = letzter.split('-').map(Number), mi = y * 12 + m - 1, her = heute - 1 - mi;
		if (her > 2) out.push({ id: 'ist', ampel: 'gelb', titel: t`Ist-Stand veraltet`, satz: t`Der letzte Ist-Stand ist von ${monthLong(mi)}, seitdem sind ${her} Monate vergangen. Mit dem Monatsabschluss bleibt der Plan nah an der Wirklichkeit.`, ziel: { art: 'abschluss', text: t`Monat abschließen` } });
		else out.push({ id: 'ist', ampel: 'gruen', titel: t`Ist-Stand aktuell (${monthLong(mi)})`, satz: '' });
	} else if (heute - sim.start >= 3)
		out.push({ id: 'ist', ampel: 'gelb', titel: t`Noch kein Ist-Stand`, satz: t`Der Plan läuft seit ${monthLong(sim.start)}, eingetragen ist noch kein Kontostand. Ohne Ist-Stände merkt der Plan nicht, wenn es anders läuft.`, ziel: { art: 'abschluss', text: t`Monat abschließen` } });

	// Retirement
	if (!sim.rp) {
		if (sim.n >= 15 * 12) out.push({ id: 'ruhestand', ampel: 'gelb', titel: t`Ruhestand nicht geplant`, satz: t`Ohne Geburtsmonate rechnet der Plan keinen Ruhestand: Gehälter laufen einfach weiter, eine Rente gibt es nicht.`, ziel: { art: 'rente', text: t`Ruhestand planen` } });
	} else if (e.rente) {
		const R = e.rente;
		if (!R.ok) out.push({ id: 'ruhestand', ampel: 'rot', titel: t`Das Geld im Ruhestand reicht nicht`, satz: `${R.knappMi !== null ? t`Zum Rentenbeginn fehlen ${eur(-R.puffer)}, ohne Änderung reicht es nur bis ${monthLong(R.knappMi - 1)}.` : t`Zum Rentenbeginn fehlen ${eur(-R.puffer)}.`} ${t`„Vom Ziel aus rechnen“ zeigt, was dafür reicht.`}`, ziel: { art: 'rente', text: t`Zum Ruhestand` } });
		else out.push({ id: 'ruhestand', ampel: 'gruen', titel: t`Ruhestand reicht`, satz: '' });
		const kurz = sim.rp.pers.filter((x) => x.bis < LEBEN_MIN);
		if (kurz.length) out.push({ id: 'leben', ampel: 'gelb', titel: t`Kurze Lebenserwartung`, satz: t`Der Plan rechnet für ${listOf(kurz.map((x) => t({ message: `${e.name(x.w)} bis ${x.bis}`, context: 'age somebody reaches' })))}. Wer länger lebt, braucht länger Geld; mit ein paar Jahren mehr ist der Plan auf der sicheren Seite.`, ziel: { art: 'rente', text: t`Lebenserwartung ansehen` } });
	}

	// goals still to come
	const verfehlt = e.etappen.filter((x) => !x.auto && !x.ok && x.t >= heute);
	const verfehltes = listOf(verfehlt.slice(0, 3).map((x) => t`„${x.e.name}“ (es fehlen ${eur(x.luecke ?? -(x.puffer ?? 0))})`));
	if (verfehlt.length) out.push({ id: 'etappen', ampel: 'gelb', titel: plural(verfehlt.length, { one: 'Eine Zieletappe verfehlt', other: '# Zieletappen verfehlt' }), satz: `${verfehlt.length > 3 ? t`${verfehltes} und ${verfehlt.length - 3} weitere` : verfehltes}.`, ziel: { art: 'etappen', text: t`Zu den Zieletappen` } });
	else if (e.etappen.some((x) => !x.auto && x.t >= heute)) out.push({ id: 'etappen', ampel: 'gruen', titel: t`Zieletappen auf Kurs`, satz: '' });

	// Taxes: with an investment account or from 100,000 € capital with interest
	const viel = rows.some((r) => r.saldo > 100_000) && (rs > 0 || !!sz.depot);
	if (!sz.steuer && (sz.depot || viel)) out.push({ id: 'steuer', ampel: 'gelb', titel: t`Steuern nicht eingerechnet`, satz: t`Steuern auf Zinsen und Gewinne sind nicht eingerechnet. Über dem Freibetrag von 1.000 € je Person im Jahr gehen gut 26 % davon ab.`, ziel: { art: 'steuer', text: t`Steuern einschalten` } });
	else if (sz.steuer) out.push({ id: 'steuer', ampel: 'gruen', titel: t`Steuern eingerechnet`, satz: '' });

	return out.sort((a, b) => RANG[a.ampel] - RANG[b.ampel]);
}
