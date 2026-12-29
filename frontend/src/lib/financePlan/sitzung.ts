/**
 * The open finance plan without an interface: plan, selection on this device, the calculations for it and every change.
 *
 * - The plan is never changed in place. `commit` changes a copy and puts it in, so components see every change
 *   by the new identity.
 * - After every change there is a new `Ansicht` (`getAnsicht`): the state and what can be read from it.
 * - What needs a window (confirmations, panels) is in components/financePlan/aktionen.tsx, saving and sync
 *   are in speicher.ts.
 */
import { plural, t } from '@lingui/core/macro';
import { abschlussMonat, type AbschlussMonat } from './abschluss';
import { empfindlichkeit, laeufe, masse, type Empfindlichkeit, type EmpfMass, type HebelKey, type Lauf } from './empfindlichkeit';
import { einstiegAngaben, einstiegPlan } from './einstieg';
import { clamp, eur, nowIdx, uid, yearOf } from './format';
import { geldfluss, geldflussSatz, type Geldfluss } from './geldfluss';
import { auswertungHeutig, etappeHeutig, inHeutigemGeld, renteHeutig } from './heutigesGeld';
import { meilensteine, type Meilensteine } from './meilensteine';
import { undoNachziehen } from './merge';
import {
	aktivesSzenario,
	beispielDaten,
	buchMonat,
	buchungArt,
	defaultRente,
	freieFarbe,
	istTopf,
	MAX_SZENARIEN,
	normalize,
	normSteuer,
	RENTE_BIS,
	renteOptionen,
	steuerStandard,
	type FinanzDaten,
	type Grund,
	type Posten,
	type Steuer,
	type Szenario,
} from './model';
import { probeLeer, probeRechnen, probeSzenario, probeTeile, type ProbeErgebnis, type ProbeWerte } from './probe';
import { planPruefen, type Pruefung } from './pruefen';
import { ruhestandQuellen, type Quellen } from './quellen';
import { rueckblickStandardJahr } from './rueckblick';
import { ruecklagenRechnen, topfName, type Ruecklagen } from './ruecklagen';
import {
	bandbreite,
	evalEtappen,
	renteEtappe,
	renteFruehestens,
	renteRechnen,
	simulate,
	teuerung,
	type Band,
	type EtappenErgebnis,
	type RenteErgebnis,
	type RentePlan,
	type Sim,
} from './simulate';
import { sollIst, type SollIst } from './sollIst';
import { Stand } from './stand';
import { planFilterLeer, type PlanFilter } from './suche';
import { uebertragen, vorschlag, type Einheit } from './uebernahme';
import {
	abstand,
	auswerten,
	gemeinsamBis,
	kennzahlen,
	mitGesamt,
	vergleichSatz,
	type Abstand,
	type AbstandPunkt,
	type Auswertung,
	type Kennzahl,
	type Mass,
} from './vergleich';
import { wirkung, type Wirkung } from './wirkung';
import { zeitraeume, zeitraum, type Zeitraum } from './zeitraum';
import { zielOptionen, zielRechnen, type ZielErgebnis, type ZielOption } from './ziel';

export type ViewName = 'ueberblick' | 'planung' | 'konten' | 'ruecklagen' | 'etappen' | 'rente' | 'monate';
export type RenteStand = RenteErgebnis | { rp: RentePlan; leer: true } | null;
export type RlArt = '' | 'ausgabe' | 'einzahlung' | 'umbuchung';

/** What this device is currently showing. None of it is saved */
export interface Wahl {
	view: ViewName;
	/** Period in the overview ($lib/financePlan/zeitraum) */
	range: string;
	compare: boolean;
	/** Show amounts in today's money (overview and pension) */
	kaufkraft: boolean;
	/** Overview: show capital after deducting the loans, or total wealth */
	schulden: boolean;
	/** Overview: show the range in the capital chart */
	bandZeigen: boolean;
	/** Transfers tab: selected month, null for the next one */
	kontoMonat: number | null;
	rlJahr: number | null;
	rlFilter: string;
	/** Search and type in the bookings of the reserves */
	rlSuche: string;
	rlArt: RlArt;
	planFilter: PlanFilter;
	monthYear: string;
	nurEreignisse: boolean;
	openYears: Set<number> | null;
	/** opened or closed by the user, otherwise the view's suggestion applies */
	zu: Record<string, boolean>;
	/** Compare scenarios: selected partner (otherwise the first visible one), hidden lines, pinned month of the bridge */
	vergleichMit: string | null;
	vergleichAus: string[];
	vergleichMonat: number | null;
	/** "Worauf es ankommt": what it is measured by */
	empfMass: EmpfMass;
	/** "Wohin das Geld geht": comparison year, null for the suggestion */
	ausgabenJahr: string | null;
	/** Yearly overview: expanded five-year steps (year divided by 5), null: the one with the current year */
	jahreOffen: Set<number> | null;
}

/** What is calculated from the plan */
export interface Rechnung {
	sim: Sim | null;
	sims: Record<string, Sim>;
	rente: RenteStand;
	etappen: EtappenErgebnis[];
	/** Range with a fluctuating investment account, null without an investment account or fluctuation */
	band: Band | null;
	rl: Ruecklagen | null;
	meilensteine: Meilensteine | null;
	/** Planned vs. actual comparison of the actual balances in the shown scenario, null without actual balances */
	sollIst: SollIst | null;
	/** Note in the overview: this finished month is not closed yet */
	abschluss: AbschlussMonat | null;
	/** Note in the overview: year for the year in review */
	rueckblick: number | null;
}

export interface FpApp extends Wahl, Rechnung {
	data: FinanzDaten | null;
	/** Change at the end of the plan caused by the last input */
	lastDelta: number | null;
	/** is there anything to undo? */
	kannZurueck: boolean;
}

/** What charts and tables show; `nominal` is the calculation with the amounts that actually flow */
export interface Anzeige {
	heutig: boolean;
	nominal: Sim;
	sim: Sim;
	etappen: EtappenErgebnis[];
	meilensteine: Meilensteine | null;
}

/** Two scenarios compared ($lib/financePlan/vergleich), for the block in the overview */
export type VergleichAnsicht =
	| { szA: Szenario; szB: Szenario; leer: true }
	| {
			szA: Szenario;
			szB: Szenario;
			leer: false;
			/** last common month in the selected period */
			bis: number;
			mass: Mass;
			/** are there loans or assets, so that total wealth differs from capital? */
			gesamtMoeglich: boolean;
			abstand: Abstand;
			ende: AbstandPunkt;
			kennzahlen: Kennzahl[];
			satz: string;
	  };

/** A change for which nobody has yet decided whether to carry it over into other scenarios */
export interface Offen {
	szId: string;
	/** the scenario before the first such change */
	vorher: Szenario;
	schritt: number;
}
export interface OffeneUebernahme {
	p: Offen;
	src: Szenario;
	es: Einheit[];
}

export interface CommitOptionen {
	/**
	 * Scenarios that the change to the shown one also goes into: so it is already decided (panel with "Gilt auch
	 * für", or `[]` if the change handles all of them itself). Without it, the bar at the bottom asks.
	 */
	ziele?: string[];
	/** Message afterwards. If the change has a visible effect, it appears in its card */
	toast?: string;
	undoable?: boolean;
}

/** Card "Effect of a change" ($lib/financePlan/wirkung) */
export interface WirkungKarte {
	w: Wirkung;
	alt: Sim;
	neu: Sim;
	heutig: boolean;
	titel: string | null;
	rueckgaengig: boolean;
}

export interface SitzungDeps {
	userId: string;
	/** Changed: save (speicher.ts) */
	speichern(delay?: number): void;
	/** Only the scenario selection has changed: remember it in the local copy, don't save */
	merken(): void;
	melde(text: string, aktion?: { label: string; fn: () => void }): void;
	zeigeWirkung(karte: WirkungKarte): void;
}

const kopie = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export const qn = (s: string): string => t`„${s}“`;

const RECHNUNG_LEER: Rechnung = { sim: null, sims: {}, rente: null, etappen: [], band: null, rl: null, meilensteine: null, sollIst: null, abschluss: null, rueckblick: null };

// eslint-disable-next-line lingui/no-unlocalized-strings -- the id of "everything" in both selections
const ALLE = 'alle';
const wahlAnfang = (): Wahl => ({
	view: 'ueberblick',
	range: ALLE,
	compare: false,
	kaufkraft: false,
	schulden: false,
	bandZeigen: false,
	kontoMonat: null,
	rlJahr: null,
	rlFilter: '',
	rlSuche: '',
	rlArt: '',
	planFilter: planFilterLeer(),
	monthYear: ALLE,
	nurEreignisse: false,
	openYears: null,
	zu: {},
	vergleichMit: null,
	vergleichAus: [],
	vergleichMonat: null,
	empfMass: 'kapital',
	ausgabenJahr: null,
	jahreOffen: null,
});

/** Remembers the last result as long as the inputs stay the same */
function gemerkt<E extends readonly unknown[], T>(rechne: (...eingabe: E) => T): (...eingabe: E) => T {
	let letzte: { eingabe: E; wert: T } | null = null;
	return (...eingabe) => {
		if (!letzte || letzte.eingabe.some((x, i) => !Object.is(x, eingabe[i]))) letzte = { eingabe, wert: rechne(...eingabe) };
		return letzte.wert;
	};
}

/** Entries of a scenario that can be switched on and off, duplicated and deleted */
export type ListenArt = 'posten' | 'kredit' | 'wert' | 'etappe' | 'depot-plan';

export type Sitzung = ReturnType<typeof createSitzung>;

export function createSitzung(deps: SitzungDeps) {
	let App: FpApp = { ...wahlAnfang(), ...RECHNUNG_LEER, data: null, lastDelta: null, kannZurueck: false };
	/** States before the last changes, as text */
	let undoListe: string[] = [];
	let offen: Offen[] = [];
	/** counts the changes, undo counts back: that way it takes open ones back with it */
	let schritt = 0;
	/** Carry-over from the bar that asks again when undone */
	let zurueck: { schritt: number; p: Offen } | null = null;
	let uebernahmen: OffeneUebernahme[] = [];

	/** "Schnell durchspielen": its own state, so that dragging a slider only updates what depends on it */
	const probe = new Stand<{
		offen: boolean;
		werte: ProbeWerte;
		/** null as long as nothing differs from the plan or the block is closed */
		ergebnis: ProbeErgebnis | null;
	}>(() => ({ offen: false, werte: probeLeer(), ergebnis: null }));
	/** "Vom Ziel aus rechnen": calculated in the background, the block follows on its own */
	const ziel = new Stand<{
		/** selected goal in years (0: as planned, minus: earlier), null: suggestion */
		jahre: number | null;
		ergebnis: ZielErgebnis | null;
		rechnet: boolean;
	}>(() => ({ jahre: null, ergebnis: null, rechnet: false }));

	const listeners = new Set<() => void>();

	/* ───────── Reading ───────── */

	const personName = (w: number | string): string => App.data?.personen?.[+w - 1] || t`Person ${w}`;
	const daten = (): FinanzDaten => App.data!;
	const S = (): Szenario => aktivesSzenario(daten());
	const szName = (id: string): string => App.data?.szenarien.find((s) => s.id === id)?.name ?? '';
	const simOpts = (d: FinanzDaten) => ({ personName, istDepot: d.istDepot });

	/** Months that the overview shows */
	const fenster = (): Zeitraum => zeitraum(App.sim!, App.range, nowIdx());
	const vergleichAn = (): boolean => App.compare && !!App.data && App.data.szenarien.length > 1;
	const heutigAn = (): boolean => App.kaufkraft && !!App.sim && (!!App.sim.iM || (vergleichAn() && Object.values(App.sims).some((x) => x.iM)));
	const zeigSim = (sim: Sim): Sim => (App.kaufkraft ? inHeutigemGeld(sim) : sim);
	const zeigAus = (a: Auswertung): Auswertung => (App.kaufkraft ? auswertungHeutig(a) : a);
	const zeigRente = (R: RenteStand, sim: Sim): RenteStand => (App.kaufkraft && R && !istLeer(R) ? renteHeutig(R, sim) : R);
	/** An amount at the end of month `mi` of the shown scenario, as it is displayed */
	const geld = (v: number, mi: number): number => (heutigAn() ? v / teuerung(App.sim!, mi) : v);

	const anzeigeVon = gemerkt((sim: Sim, heutig: boolean, etappen: EtappenErgebnis[], ms: Meilensteine | null, kaufkraft: boolean): Anzeige => {
		const gezeigt = kaufkraft ? inHeutigemGeld(sim) : sim;
		return {
			heutig,
			nominal: sim,
			sim: gezeigt,
			etappen: heutig ? etappen.map((e) => etappeHeutig(e, sim)) : etappen,
			meilensteine: heutig ? meilensteine(gezeigt, nowIdx(), personName) : ms,
		};
	});
	const anzeige = (): Anzeige | null => (App.sim ? anzeigeVon(App.sim, heutigAn(), App.etappen, App.meilensteine, App.kaufkraft) : null);

	/** Hidden in the capital chart? Never the shown scenario */
	const linieAus = (id: string): boolean => id !== S().id && App.vergleichAus.includes(id);
	/** What the shown scenario is compared with: the selected one, otherwise the first visible one */
	function vergleichPartner(): Szenario {
		const andere = daten().szenarien.filter((s) => s.id !== S().id);
		return andere.find((s) => s.id === App.vergleichMit && !linieAus(s.id)) ?? andere.find((s) => !linieAus(s.id)) ?? andere[0];
	}
	/** The shown scenario with retirement and goals, as calculated */
	function auswertung(): Auswertung {
		const R = App.rente;
		const voll = R && !istLeer(R) ? R : null;
		return { sim: App.sim!, rente: voll, renteSpaeter: !!R && istLeer(R), frueh: voll?.frueh ?? null, etappen: App.etappen };
	}
	const vergleichVon = gemerkt((a: Sim, b: Sim, von: number, bis: number | null, mass: Mass, ganz: boolean): VergleichAnsicht => {
		const szA = S(), szB = vergleichPartner();
		if (bis === null) return { szA, szB, leer: true };
		const ab = abstand(a, b, von - 1, bis, mass);
		return {
			szA,
			szB,
			leer: false,
			bis,
			mass,
			gesamtMoeglich: mitGesamt(a, b, bis, ganz ? -Infinity : von),
			abstand: ab,
			ende: ab.punkte[ab.punkte.length - 1],
			kennzahlen: kennzahlen(zeigAus(auswertung()), zeigAus(auswerten(App.sims[szB.id], daten())), bis, mass, { von: ganz ? -Infinity : von, heute: nowIdx() }),
			satz: vergleichSatz(szA.name, szB.name, ab, mass),
		};
	});
	function vergleich(): VergleichAnsicht | null {
		if (!vergleichAn() || !App.sim) return null;
		const F = fenster(), a = zeigSim(App.sim), b = zeigSim(App.sims[vergleichPartner().id]);
		const ende = gemeinsamBis(a, b, F.bis), bis = ende !== null && ende >= F.von - 1 ? ende : null;
		// "Gesamt" also counts what was already there before the plan started
		const gesamt = bis !== null && App.schulden && mitGesamt(a, b, bis, F.ganz ? -Infinity : F.von);
		return vergleichVon(a, b, F.von, bis, gesamt ? 'gesamt' : 'kapital', F.ganz);
	}
	/** Month of the bridge: pinned or the end, always within the common period */
	const brueckenMonat = (v: Extract<VergleichAnsicht, { leer: false }>): number =>
		App.vergleichMonat === null ? v.bis : clamp(App.vergleichMonat, v.abstand.punkte[0].mi, v.bis);

	/** One run down and one up per assumption, calculated once per monthly calculation (about 15 ms), evaluated per measure */
	const empfLaeufe = gemerkt((sim: Sim): { alle: Lauf[]; je: Map<string, Empfindlichkeit> } => ({ alle: laeufe(sim.sz, daten(), !!sim.rp, { personName }), je: new Map() }));
	function empfBasis() {
		const { sim, rente, frueh } = auswertung();
		return { sim, rente, frueh };
	}
	function empf(): (Empfindlichkeit & { masse: EmpfMass[]; bis: number }) | null {
		if (!App.data || !App.sim) return null;
		const basis = empfBasis(), { bis } = fenster(), heutig = heutigAn(), { alle, je } = empfLaeufe(App.sim);
		const key = `${App.empfMass}:${bis}:${heutig}`;
		let e = je.get(key);
		if (!e) je.set(key, (e = empfindlichkeit(basis, alle, App.empfMass, bis, App.data, heutig)));
		return { ...e, masse: masse(basis), bis };
	}

	/** Selectable goals and the selected one (null: the suggestion, two years earlier if the plan is enough, else as planned) */
	function zielWahl(gewaehlt: number | null = ziel.state.jahre): { optionen: ZielOption[]; jahre: number } {
		const optionen = App.sim ? zielOptionen(App.sim, nowIdx()) : [];
		const gibtEs = (j: number) => optionen.some((o) => o.jahre === j);
		if (gewaehlt !== null && gibtEs(gewaehlt)) return { optionen, jahre: gewaehlt };
		const R = App.rente, wunsch = R && !istLeer(R) && R.ok ? -2 : 0;
		return { optionen, jahre: gibtEs(wunsch) ? wunsch : (optionen[0]?.jahre ?? 0) };
	}

	const prWegKey = 'finanzplan:pruefen-weg:' + deps.userId;
	function pruefWeg(): Set<string> {
		try {
			return new Set(JSON.parse(localStorage.getItem(prWegKey) || '[]') as string[]);
		} catch {
			return new Set();
		}
	}
	const pruefungen = gemerkt((sim: Sim, etappen: EtappenErgebnis[], data: FinanzDaten, heute: number): Pruefung[] =>
		planPruefen({ sim, rente: auswertung().rente, etappen, data, heute, name: personName })
	);
	function pruefen(): { offen: Pruefung[]; gruen: Pruefung[]; weg: Pruefung[] } | null {
		if (!App.data || !App.sim) return null;
		const alle = pruefungen(App.sim, App.etappen, App.data, nowIdx()), weg = pruefWeg(), sz = S().id;
		const aus = (p: Pruefung) => weg.has(`${sz}:${p.id}`);
		return {
			offen: alle.filter((p) => p.ampel !== 'gruen' && !aus(p)),
			gruen: alle.filter((p) => p.ampel === 'gruen'),
			weg: alle.filter((p) => p.ampel !== 'gruen' && aus(p)),
		};
	}

	/** Selected month in the transfers tab, otherwise the next one */
	function kontoMonat(): number {
		const rows = App.sim!.horizon, first = rows[0].mi, last = rows[rows.length - 1].mi, mi = App.kontoMonat;
		return mi === null || mi < first || mi > last ? clamp(nowIdx() + 1, first, last) : mi;
	}
	const geldflussVon = gemerkt((sim: Sim, mi: number): (Geldfluss & { satz: string }) | null => {
		const g = geldfluss(sim, sim.sz, mi, personName);
		return g && g.fluesse.length ? { ...g, satz: geldflussSatz(g) } : null;
	});
	const quellenVon = gemerkt((sim: Sim, R: RenteErgebnis): Quellen => ruhestandQuellen(sim, R));
	function quellen(): Quellen | null {
		const R = App.rente;
		return App.sim && R && !istLeer(R) ? quellenVon(zeigSim(App.sim), R) : null;
	}

	/** Selectable years in the reserves tab: from the plan start to next year or to the last booking */
	function rlJahrAuswahl(): { y0: number; y1: number; y: number } {
		const R = App.rl!, ny = yearOf(nowIdx()), y0 = yearOf(R.first);
		const spaet = Math.max(ny + 1, ...R.buchungen.map((b) => yearOf(buchMonat(b))));
		const y1 = Math.max(y0, Math.min(spaet, yearOf(R.last)));
		return { y0, y1, y: App.rlJahr === null || App.rlJahr < y0 || App.rlJahr > y1 ? clamp(ny, y0, y1) : App.rlJahr };
	}
	const rlPhase = (y: number): 'vergangen' | 'jetzt' | 'zukunft' => {
		const ny = yearOf(nowIdx());
		// eslint-disable-next-line lingui/no-unlocalized-strings -- ids
		return y < ny ? 'vergangen' : y === ny ? 'jetzt' : 'zukunft';
	};
	/** "für 2027 noch 2.800 €", worded to suit the year. Part of a sentence: "Das Konto hat …" */
	function rlRestText(v: number, y: number): string {
		if (rlPhase(y) === 'vergangen') return v >= -0.5 ? t`Ende ${y} noch ${eur(v)}` : t`Ende ${y} ${eur(v)}`;
		return v >= -0.5 ? t`für ${y} noch ${eur(v)}` : t`für ${y} ${eur(v)}`;
	}

	/** Expanded years in "Monat für Monat", without a choice the first plan year and the current one */
	const offeneJahre = (): ReadonlySet<number> => App.openYears ?? new Set([yearOf(App.sim!.horizon[0].mi), yearOf(nowIdx())]);

	/** What components have calculated for them */
	const ablesen = {
		S,
		szName,
		personName,
		topfName: (id: string): string => topfName(id, daten()),
		/** Scenarios in which this pot exists */
		topfSzenarien: (id: string): Szenario[] => daten().szenarien.filter((s) => s.posten.some((x) => x.id === id)),
		fenster,
		rangeOptions: (): { v: string; label: string }[] => zeitraeume(App.sim!, nowIdx()),
		anzeige,
		heutigAn,
		zeigSim,
		zeigRente,
		geld,
		vergleich,
		linieAus,
		brueckenMonat,
		empfindlichkeit: empf,
		zielWahl,
		pruefen,
		quellen,
		geldfluss: () => (App.sim ? geldflussVon(App.sim, kontoMonat()) : null),
		kontoMonat,
		rlJahrAuswahl,
		rlPhase,
		rlRestText,
		offeneJahre,
	};
	/**
	 * Everything components read, new after every change. The functions in it are also different every time: the
	 * React Compiler remembers the result of a call as long as the function is the same, and would otherwise show the
	 * old state.
	 */
	const ansicht = () => ({
		App: App as Readonly<FpApp>,
		...(Object.fromEntries(Object.entries(ablesen).map(([name, fn]) => [name, (fn as (...a: unknown[]) => unknown).bind(null)])) as typeof ablesen),
		probe,
		ziel,
		/** Changes whose carry-over still has to be decided */
		uebernahmen,
	});
	let aktuell = ansicht();
	function melden(): void {
		aktuell = ansicht();
		for (const listener of [...listeners]) listener();
	}

	/* ───────── Calculating ───────── */

	function rechnen(): void {
		const d = App.data;
		if (!d) {
			App = { ...App, ...RECHNUNG_LEER };
			probe.update({ ergebnis: null });
			return;
		}
		const sims = Object.fromEntries(d.szenarien.map((sz) => [sz.id, simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente, simOpts(d))]));
		const sz = aktivesSzenario(d), sim = sims[sz.id];
		// Retirement: need, earliest start and the automatic first goal
		const rente = renteRechnen(sim);
		let auto = null;
		if (rente && !istLeer(rente)) {
			rente.frueh = renteFruehestens(sz, sim, d);
			auto = renteEtappe(rente);
			const row = sim.rows[rente.kU];
			if (row) row.etappen = [...row.etappen, auto];
		}
		const etappen = evalEtappen(sim, auto);
		App = {
			...App,
			sims,
			sim,
			rente,
			etappen,
			// The same verdicts with a fluctuating investment account (about 20 ms for 500 runs over 50 years)
			band: bandbreite(sim, etappen, rente && !istLeer(rente) ? rente : null),
			rl: ruecklagenRechnen(sim, d.ruecklagen.buchungen, d),
			meilensteine: meilensteine(sim, nowIdx(), personName),
			sollIst: Object.keys(d.ist).length || Object.keys(d.istDepot ?? {}).length ? sollIst(sz, d.ist, d.ruecklagen.buchungen, d.rente, simOpts(d)) : null,
		};
		hinweise();
		// A selection that no longer exists falls back to the default
		if (!zeitraeume(sim, nowIdx()).some((o) => o.v === App.range)) App = { ...App, range: ALLE };
		if (!masse(empfBasis()).includes(App.empfMass)) App = { ...App, empfMass: 'kapital' };
		probeRechnenJetzt();
	}

	const absWegKey = 'finanzplan:abschluss-weg:' + deps.userId, rbWegKey = 'finanzplan:rueckblick-weg:' + deps.userId;
	const gemerktAls = (key: string): string | null => {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	};
	const merkeAls = (key: string, wert: string): void => {
		try {
			localStorage.setItem(key, wert);
		} catch {
			// storage blocked: only applies until closing
		}
	};
	/** Notes in the overview: first close the month, then look back */
	function hinweise(): void {
		const abschluss = abschlussHinweis();
		App = { ...App, abschluss, rueckblick: abschluss ? null : rueckblickHinweis() };
	}
	function abschlussHinweis(): AbschlussMonat | null {
		if (!Object.keys(daten().ist).length) return null; // those who don't keep actual balances are not nagged
		const m = abschlussMonat(daten(), S(), nowIdx(), new Date().getDate());
		return !m || m.erledigt || m.vorgezogen || gemerktAls(absWegKey) === m.mk ? null : m;
	}
	/** From mid-December and in January */
	function rueckblickHinweis(): number | null {
		const d = new Date(), m = d.getMonth();
		if (!(m === 11 && d.getDate() >= 15) && m !== 0) return null;
		const y = rueckblickStandardJahr(App.sim!, nowIdx());
		return y === null || gemerktAls(rbWegKey) === String(y) ? null : y;
	}

	const endwert = (): number => (App.sim ? App.sim.horizon[App.sim.horizon.length - 1].saldo : 0);

	/* ───────── Changing ───────── */

	/** Puts in a new plan and recalculates */
	function einsetzen(data: FinanzDaten | null): void {
		App = { ...App, data };
		rechnen();
		uebernahmen = offeneFinden();
		offen = uebernahmen.map((x) => x.p); // without open ones where there is nothing left to do
		App = { ...App, kannZurueck: undoListe.length > 0 };
	}
	const jetzt = (): string => new Date().toISOString();

	/**
	 * Every change to the plan goes through here: snapshot for undo, change, recalculate, save.
	 * `fn` gets a copy and may change it freely.
	 */
	function commit(fn: (d: FinanzDaten) => void, opts: CommitOptionen = {}): void {
		const alt = daten(), before = JSON.stringify(alt), neu = JSON.parse(before) as FinanzDaten;
		const vorEnde = endwert(), altAus = App.sim ? auswertung() : null, prevSz = S().id;
		fn(neu);
		const vorher = alt.szenarien.find((s) => s.id === prevSz), nachher = neu.szenarien.find((s) => s.id === prevSz);
		if (opts.ziele && vorher && nachher) {
			for (const id of opts.ziele) {
				const z = neu.szenarien.find((s) => s.id === id);
				if (z && z !== nachher) uebertragen(z, vorher, nachher);
			}
		}
		// What was not changed here in the shown scenario does not belong to the open carry-overs
		offenNachziehen(alt, neu, opts.ziele ? null : prevSz);
		neu.geaendert = jetzt();
		undoListe = [...undoListe, before].slice(-60);
		schritt++;
		if (!opts.ziele && vorher && nachher && !offen.some((p) => p.szId === prevSz)) offen = [...offen, { szId: prevSz, vorher: kopie(vorher), schritt }];
		einsetzen(neu);
		const bleibt = prevSz === S().id, d = endwert() - vorEnde;
		App = { ...App, lastDelta: !bleibt ? null : Math.abs(d) >= 1 ? d : App.lastDelta };
		deps.speichern();
		melden();
		// What the change to the shown scenario does: card with the course, the message then appears inside it
		const w = altAus && bleibt ? wirkung(zeigAus(altAus), zeigAus(auswertung())) : null;
		if (w && altAus) deps.zeigeWirkung({ w, alt: zeigSim(altAus.sim), neu: zeigSim(App.sim!), heutig: heutigAn(), titel: opts.toast ?? null, rueckgaengig: true });
		else if (opts.toast) deps.melde(opts.toast, opts.undoable ? { label: t`Rückgängig`, fn: undo } : undefined);
	}
	/** Change to the shown scenario */
	const imSzenario = (fn: (s: Szenario, d: FinanzDaten) => void, opts?: CommitOptionen): void => commit((d) => fn(aktivesSzenario(d), d), opts);

	function undo(): void {
		const prev = undoListe.at(-1);
		if (!prev) {
			deps.melde(t`Es gibt nichts zum Rückgängigmachen.`);
			return;
		}
		undoListe = undoListe.slice(0, -1);
		const altAus = App.sim ? auswertung() : null, altSz = App.data ? S().id : null;
		schritt--;
		// Open carry-overs whose first change has been undone are dropped; an undone
		// carry-over from the bar asks again
		offen = offen.filter((p) => p.schritt <= schritt);
		if (zurueck && zurueck.schritt === schritt + 1) {
			offen = [zurueck.p, ...offen];
			zurueck = null;
		}
		App = { ...App, lastDelta: null };
		einsetzen({ ...(JSON.parse(prev) as FinanzDaten), geaendert: jetzt() });
		deps.speichern();
		melden();
		const w = altAus && altSz === S().id ? wirkung(zeigAus(altAus), zeigAus(auswertung())) : null;
		if (w && altAus) deps.zeigeWirkung({ w, alt: zeigSim(altAus.sim), neu: zeigSim(App.sim!), heutig: heutigAn(), titel: t`Letzte Änderung rückgängig gemacht.`, rueckgaengig: false });
		else deps.melde(t`Letzte Änderung rückgängig gemacht.`);
	}

	/** A different plan instead of this one, without history: start, onboarding, a state from elsewhere, everything reset */
	function ersetzen(data: FinanzDaten | null): void {
		undoListe = [];
		offen = [];
		zurueck = null;
		App = { ...App, lastDelta: null };
		einsetzen(data);
		melden();
	}
	/**
	 * A state from outside (server or merge, with this device's scenario). Undo is
	 * brought up to date and afterwards only takes back what was changed here.
	 */
	function uebernehmen(next: unknown, base: unknown, remote: unknown): void {
		undoListe = undoNachziehen(undoListe, base, remote);
		const alt = App.data, neu = next ? normalize(next) : null;
		offenNachziehen(alt, neu, null); // what came from the other device is not a change from here
		App = { ...App, lastDelta: null };
		einsetzen(neu);
		melden();
	}
	/** A new plan from here (onboarding, sample data, first import): put it in and save right away */
	function anlegen(data: FinanzDaten, delay?: number): void {
		ersetzen(data);
		deps.speichern(delay);
	}

	/* ───────── Carrying over into other scenarios ───────── */

	/** Changes that don't count as the open scenario's own also go into its earlier state */
	function offenNachziehen(alt: FinanzDaten | null, neu: FinanzDaten | null, ausser: string | null): void {
		if (!alt || !neu) {
			offen = [];
			return;
		}
		offen = offen.map((p) => {
			const a = alt.szenarien.find((s) => s.id === p.szId), b = neu.szenarien.find((s) => s.id === p.szId);
			if (p.szId === ausser || !a || !b) return p;
			const vorher = kopie(p.vorher);
			uebertragen(vorher, a, b);
			return { ...p, vorher };
		});
	}
	/** For each open change, the parts where there is still something to do in other scenarios */
	function offeneFinden(): OffeneUebernahme[] {
		const d = App.data;
		if (!d || d.szenarien.length < 2) return [];
		return offen.flatMap((p) => {
			const src = d.szenarien.find((s) => s.id === p.szId);
			if (!src) return [];
			const es = vorschlag(p.vorher, src, d.szenarien.filter((s) => s.id !== p.szId), { personName }).filter((e) => e.ziele.some((z) => z.stand !== 'schon'));
			return es.length ? [{ p, src, es }] : [];
		});
	}
	function offenSetzen(liste: Offen[]): void {
		offen = liste;
		uebernahmen = offeneFinden();
		melden();
	}
	/** Carries an open change over into the selected scenarios: scenario ID → parts */
	function uebernahmeAnwenden(x: OffeneUebernahme, wahl: Map<string, Set<string>>): void {
		const ziele = [...wahl.keys()].filter((id) => wahl.get(id)!.size);
		if (!ziele.length) {
			offenSetzen(offen.filter((p) => p !== x.p));
			deps.melde(t`Gilt nur in „${x.src.name}“.`);
			return;
		}
		offen = offen.filter((p) => p !== x.p);
		const teile = new Set([...wahl.values()].flatMap((s) => [...s]));
		const wo = ziele.length === 1 ? qn(szName(ziele[0])) : t`${ziele.length} Szenarien`;
		commit(
			(d) => {
				const src = d.szenarien.find((s) => s.id === x.src.id);
				for (const id of ziele) {
					const z = d.szenarien.find((s) => s.id === id);
					if (z && src) uebertragen(z, x.p.vorher, src, wahl.get(id));
				}
			},
			{ ziele: [], toast: plural(teile.size, { one: `Übernommen in ${wo}.`, other: `# Änderungen übernommen in ${wo}.` }), undoable: true }
		);
		zurueck = { schritt, p: x.p };
	}
	/** As suggested: for each part, the preselected scenarios */
	function uebernahmeVorschlagen(x: OffeneUebernahme): void {
		const wahl = new Map<string, Set<string>>();
		for (const e of x.es) for (const z of e.ziele) if (z.vor && z.stand !== 'schon') wahl.set(z.id, (wahl.get(z.id) ?? new Set()).add(e.key));
		uebernahmeAnwenden(x, wahl);
	}

	/* ───────── Selection on this device ───────── */

	function zeige(change: Partial<Wahl>): void {
		App = { ...App, ...change, ...(change.view && change.view !== App.view ? { lastDelta: null } : {}) };
		melden();
	}
	/** Each device decides for itself which scenario is shown: no change to the plan */
	function szenarioZeigen(id: string, change: Partial<Wahl> = {}): void {
		if (id === daten().aktivesSzenario) return;
		App = { ...App, ...change, data: { ...daten(), aktivesSzenario: id }, lastDelta: null };
		rechnen();
		deps.merken();
		melden();
	}
	function vergleichMit(id: string): void {
		if (App.vergleichMit === id && !linieAus(id)) return;
		zeige({ vergleichMit: id, vergleichAus: App.vergleichAus.filter((x) => x !== id), vergleichMonat: null });
	}
	/** Swap sides: the partner is shown */
	function vergleichTauschen(): void {
		const bisher = daten().aktivesSzenario;
		szenarioZeigen(vergleichPartner().id, { vergleichMit: bisher, vergleichAus: App.vergleichAus.filter((x) => x !== bisher) });
	}
	function vergleichLinie(id: string): void {
		const aus = App.vergleichAus.includes(id);
		const sichtbar = daten().szenarien.filter((s) => s.id !== daten().aktivesSzenario && !linieAus(s.id));
		if (!aus && sichtbar.length <= 1) return; // one line to compare with always remains
		zeige({
			vergleichAus: aus ? App.vergleichAus.filter((x) => x !== id) : [...App.vergleichAus, id],
			...(!aus && App.vergleichMit === id ? { vergleichMit: null, vergleichMonat: null } : {}),
		});
	}
	function jahrKlappen(y: number): void {
		if (App.monthYear !== 'alle') return;
		const s = new Set(offeneJahre());
		if (!s.delete(y)) s.add(y);
		zeige({ openYears: s });
	}
	/** "Monat für Monat": open all years, or only the first */
	function jahreKlappen(): void {
		const ys = [...new Set(App.sim!.horizon.map((r) => yearOf(r.mi)))];
		zeige({ openYears: new Set(ys.every((y) => offeneJahre().has(y)) ? [ys[0]] : ys) });
	}
	/** Yearly overview: one five-year step */
	function blockKlappen(b: number): void {
		const s = new Set(App.jahreOffen ?? [Math.floor(yearOf(nowIdx()) / 5)]);
		if (!s.delete(b)) s.add(b);
		zeige({ jahreOffen: s });
	}
	const bloeckeKlappen = (alleOffen: boolean): void => zeige({ jahreOffen: new Set(alleOffen ? [] : App.sim!.horizon.map((r) => Math.floor(yearOf(r.mi) / 5))) });
	/** Collapsed parts in the views */
	const klappen = (panel: string, zu: boolean): void => zeige({ zu: { ...App.zu, [panel]: zu } });

	function pruefAusblenden(id: string): void {
		merkeAls(prWegKey, JSON.stringify([...pruefWeg().add(`${S().id}:${id}`)]));
		melden();
		deps.melde(t`Ausgeblendet für „${S().name}“ auf diesem Gerät. Unter „Plan prüfen“ lässt es sich wieder zeigen.`);
	}
	function pruefZeigen(): void {
		merkeAls(prWegKey, JSON.stringify([...pruefWeg()].filter((x) => !x.startsWith(S().id + ':'))));
		melden();
	}
	function abschlussAusblenden(): void {
		if (!App.abschluss) return;
		merkeAls(absWegKey, App.abschluss.mk);
		App = { ...App, abschluss: null };
		melden();
		deps.melde(t`Ausgeblendet bis zum nächsten Monat. Abschließen geht weiter über „Monat für Monat“.`);
	}
	function rueckblickAusblenden(): void {
		if (App.rueckblick === null) return;
		merkeAls(rbWegKey, String(App.rueckblick));
		App = { ...App, rueckblick: null };
		melden();
		deps.melde(t`Ausgeblendet. Der Rückblick bleibt über „Monat für Monat“ erreichbar.`);
	}

	/* ───────── Schnell durchspielen ─────────
	   Nothing is saved. It is calculated at most once per frame. */

	const probeTeileJetzt = (): string[] => (App.data && App.sim ? probeTeile(S(), probe.state.werte, personName, App.sim.rp) : []);
	function probeRechnenJetzt(): void {
		const { offen: auf, werte } = probe.state;
		probe.update({ ergebnis: App.data && auf && probeTeileJetzt().length ? probeRechnen(S(), App.data, werte, simOpts(App.data)) : null });
	}
	let probeRaf = 0;
	function probeSetzen(change: Partial<ProbeWerte>): void {
		probe.update({ werte: { ...probe.state.werte, ...change } });
		if (probeRaf) return;
		probeRaf = requestAnimationFrame(() => {
			probeRaf = 0;
			probeRechnenJetzt();
		});
	}
	/** Switch "45 Beitragsjahre" of a person (0 or 1); same as in the plan means not set */
	function probeLang45(i: 0 | 1, an: boolean): void {
		const lang45 = [...probe.state.werte.lang45] as ProbeWerte['lang45'];
		lang45[i] = an === !!S().rente.lang45?.[i] ? null : an;
		probeSetzen({ lang45 });
	}
	function probeKlappen(): void {
		probe.update({ offen: !probe.state.offen });
		probeRechnenJetzt();
	}
	function probeZuruecksetzen(): void {
		probe.update({ werte: probeLeer() });
		probeRechnenJetzt();
	}
	/** A lever from "Worauf es ankommt": only this value, everything else as in the plan */
	function empfDurchspielen(key: HebelKey, v: number): void {
		probe.update({ werte: { ...probeLeer(), [key]: v }, offen: true });
		probeRechnenJetzt();
	}

	/* ───────── Calculating from the goal ─────────
	   In the background, as soon as the pension tab is shown (bisections over the monthly run, 50 to 300 ms) */

	let zielFuer: { sim: Sim; jahre: number } | null = null, zielTimer: ReturnType<typeof setTimeout> | undefined;
	function zielPlanen(): void {
		const { sim, rente } = App;
		if (!App.data || !sim || !rente || istLeer(rente)) return;
		const { jahre } = zielWahl();
		if (zielFuer && zielFuer.sim === sim && zielFuer.jahre === jahre) return;
		const fuer = (zielFuer = { sim, jahre });
		ziel.update({ rechnet: true });
		clearTimeout(zielTimer);
		zielTimer = setTimeout(() => {
			if (zielFuer !== fuer || App.sim !== sim) return;
			ziel.update({ ergebnis: zielRechnen(S(), daten(), jahre, nowIdx(), { personName }), rechnet: false });
		}, 30);
	}
	function zielWaehlen(jahre: number): void {
		ziel.update({ jahre });
		zielPlanen();
	}

	/* ───────── Scenarios ───────── */

	const szenarienVoll = (): boolean => {
		if (daten().szenarien.length < MAX_SZENARIEN) return false;
		deps.melde(t`Es gehen höchstens ${MAX_SZENARIEN} Szenarien.`);
		return true;
	};
	/** Creates a copy as a new scenario and shows it */
	function szenarioAnlegen(name: string, bauen: () => Szenario, opts?: CommitOptionen): void {
		commit((d) => {
			const neu = bauen();
			neu.id = uid();
			neu.name = name;
			neu.farbe = freieFarbe(new Set(d.szenarien.map((s) => s.farbe)));
			d.szenarien.push(neu);
			d.aktivesSzenario = neu.id;
		}, opts);
	}
	function szenarioKopieren(name: string): void {
		const src = S();
		szenarioAnlegen(name, () => kopie(src), { toast: t`Szenario „${name}“ angelegt.` });
	}
	/** The what-if as a new scenario: the same copy that was calculated */
	function probeAlsSzenario(name: string): void {
		const src = S(), w = probe.state.werte;
		// Reset first: the new scenario is shown right away and already has the changes
		probe.update({ werte: probeLeer() });
		szenarioAnlegen(name, () => probeSzenario(src, w), { toast: t`Szenario „${name}“ angelegt. Mit „Szenarien vergleichen“ seht ihr es neben „${src.name}“.` });
	}
	/** A way to the goal as a new scenario, then preselected for comparison with the previous one */
	function zielAlsSzenario(name: string, sz: Szenario): void {
		const src = S();
		App = { ...App, vergleichMit: src.id };
		szenarioAnlegen(
			name,
			() => {
				const neu = kopie(sz);
				for (const p of neu.posten) if (p.id === 'ziel-sparen') p.id = uid();
				return neu;
			},
			{ ziele: [], toast: t`Szenario „${name}“ angelegt. Im Überblick lässt es sich mit „${src.name}“ vergleichen.` }
		);
	}
	const szenarioUmbenennen = (id: string, name: string): void =>
		commit(
			(d) => {
				const s = d.szenarien.find((x) => x.id === id);
				if (s) s.name = name;
			},
			{ toast: t`Szenario umbenannt.` }
		);
	function szenarioLoeschen(id: string): void {
		const name = szName(id);
		commit(
			(d) => {
				d.szenarien = d.szenarien.filter((s) => s.id !== id);
				d.aktivesSzenario = d.szenarien[0].id;
			},
			{ toast: t`Szenario „${name}“ gelöscht.`, undoable: true }
		);
	}

	/* ───────── Planning entries ───────── */

	/** The list of a scenario in which entries of this type are kept */
	function liste(s: Szenario, art: ListenArt): { id: string; name?: string; aktiv?: boolean }[] {
		if (art === 'posten') return s.posten;
		if (art === 'kredit') return (s.kredite ??= []);
		if (art === 'wert') return (s.werte ??= []);
		if (art === 'etappe') return s.etappen;
		return s.depot?.plaene ?? [];
	}
	const umschalten = (art: 'posten' | 'kredit' | 'wert', id: string): void =>
		imSzenario((s) => {
			const x = liste(s, art).find((y) => y.id === id);
			if (x) x.aktiv = !x.aktiv;
		});
	const DUPLIZIERT: Record<ListenArt, string> = {
		posten: t`Posten dupliziert.`,
		kredit: t`Kredit dupliziert.`,
		wert: t`Vermögenswert dupliziert.`,
		etappe: t`Zieletappe dupliziert.`,
		'depot-plan': t`Zeitraum dupliziert. Zum Ändern anklicken.`,
	};
	const kopieName = (name = ''): string => t`${name} (Kopie)`;
	function duplizieren(art: ListenArt, id: string): void {
		if (art === 'posten' && istTopf(S().posten.find((p) => p.id === id)) && daten().szenarien.length > 1) {
			topfDuplizieren(id);
			return;
		}
		imSzenario(
			(s) => {
				const L = liste(s, art), i = L.findIndex((x) => x.id === id);
				if (i < 0) return;
				const neu = { ...L[i], id: uid(), ...(art === 'depot-plan' ? {} : { name: kopieName(L[i].name) }) };
				// Goals are ordered by date anyway, the copy goes to the end
				L.splice(art === 'etappe' ? L.length : i + 1, 0, neu);
			},
			{ toast: DUPLIZIERT[art], undoable: true }
		);
	}
	/** The copy of a pot is a new pot and goes into all scenarios */
	const topfDuplizieren = (id: string): void =>
		commit(
			(d) => {
				const q = aktivesSzenario(d).posten.find((x) => x.id === id);
				if (!q) return;
				const neu: Posten = { ...q, id: uid(), name: kopieName(q.name) };
				for (const s of d.szenarien) {
					const i = s.posten.findIndex((x) => x.id === id);
					s.posten.splice(i < 0 ? s.posten.length : i + 1, 0, { ...neu });
				}
			},
			{ ziele: [], toast: t`Topf dupliziert, in allen Szenarien.`, undoable: true }
		);
	/** Deletes in the shown scenario. `ziele`: already decided, otherwise the bar asks about the others */
	function loeschen(art: ListenArt, id: string, ziele?: string[]): void {
		const x = liste(kopie(S()), art).find((y) => y.id === id);
		if (!x) return;
		const { name = '' } = x;
		const toast = { posten: t`„${name}“ gelöscht.`, kredit: t`Kredit „${name}“ gelöscht.`, wert: t`Vermögenswert „${name}“ gelöscht.`, etappe: t`Zieletappe „${name}“ gelöscht.`, 'depot-plan': t`Zeitraum gelöscht.` }[art];
		imSzenario(
			(s) => {
				const L = liste(s, art), i = L.findIndex((y) => y.id === id);
				if (i >= 0) L.splice(i, 1);
			},
			{ ...(ziele ? { ziele } : {}), toast, undoable: true }
		);
	}

	/** Take over a pot that is missing in the shown scenario from another one */
	function topfAufnehmen(id: string): void {
		const q = daten().szenarien.flatMap((s) => s.posten).find((x) => x.id === id && istTopf(x));
		if (!q || S().posten.some((x) => x.id === id)) return;
		imSzenario((s) => s.posten.push({ ...q }), { ziele: [], toast: t`„${q.name}“ ist jetzt auch in diesem Szenario.`, undoable: true });
	}
	function buchungDuplizieren(id: string): void {
		commit(
			(d) => {
				const b = d.ruecklagen.buchungen.find((x) => x.id === id);
				if (b) d.ruecklagen.buchungen.push({ ...b, id: uid() });
			},
			{ toast: t`Kopie angelegt. Zum Ändern anklicken.`, undoable: true }
		);
	}
	function buchungLoeschen(id: string): void {
		const b = daten().ruecklagen.buchungen.find((x) => x.id === id);
		if (!b) return;
		const name = b.text || { ausgabe: t`Ausgabe`, einzahlung: t`Einzahlung`, umbuchung: t`Umbuchung` }[buchungArt(b)];
		commit(
			(d) => {
				d.ruecklagen.buchungen = d.ruecklagen.buchungen.filter((x) => x.id !== id);
			},
			{ toast: t`„${name}“ gelöscht.`, undoable: true }
		);
	}
	function privatLoeschen(id: string): void {
		const p = daten().privat?.find((x) => x.id === id);
		if (!p) return;
		commit(
			(d) => {
				d.privat = d.privat?.filter((x) => x.id !== id);
				if (!d.privat?.length) delete d.privat;
			},
			{ ziele: [], toast: t`„${p.name}“ gelöscht.`, undoable: true }
		);
	}

	/* ───────── Fields in the tabs ───────── */

	/** A value of the basics. The duration in years cancels "bis Lebensende" */
	function grund<K extends keyof Grund>(key: K, wert: Grund[K]): void {
		if (key !== 'jahre' && S().grund[key] === wert) return;
		if (key === 'jahre' && !S().grund.bisLebensende && S().grund.jahre === wert) return;
		imSzenario((s) => {
			s.grund[key] = wert;
			if (key === 'jahre') s.grund.bisLebensende = false;
		});
		if (key === 'startmonat') zeige({ openYears: null });
	}
	function bisLebensende(): void {
		if (S().grund.bisLebensende && App.sim?.rp) return;
		imSzenario((s) => void (s.grund.bisLebensende = true));
	}
	/** Switch taxes on interest and gains on and off */
	function steuerAn(an: boolean): void {
		const personen = daten().rente ? daten().rente!.personen.filter((p) => p.geburt).length : 1;
		imSzenario((s) => {
			if (an) s.steuer = steuerStandard(personen);
			else delete s.steuer;
		});
	}
	function steuer(key: keyof Steuer, wert: number): void {
		const alt = S().steuer;
		if (!alt) return;
		const val = normSteuer({ ...alt, [key]: wert })[key];
		if (alt[key] !== val) imSzenario((s) => void (s.steuer![key] = val));
	}

	/** Correction, note and own amount into the investment account for a month; an empty entry is dropped */
	function monat(mk: string, change: { korrektur?: number; notiz?: string; depot?: number | null }): void {
		const { korrektur = 0, notiz = '', depot = null } = S().monate[mk] ?? {}, alt = { korrektur, notiz, depot };
		if ((Object.keys(change) as (keyof typeof change)[]).every((k) => alt[k] === change[k])) return;
		imSzenario((s) => {
			const cur = { ...(s.monate[mk] ?? { korrektur: 0, notiz: '' }) };
			if (change.korrektur !== undefined) cur.korrektur = change.korrektur;
			if (change.notiz !== undefined) cur.notiz = change.notiz;
			if (change.depot === null) delete cur.depot;
			else if (change.depot !== undefined) cur.depot = change.depot;
			if (!cur.korrektur && !cur.notiz && cur.depot === undefined) delete s.monate[mk];
			else s.monate[mk] = cur;
		});
	}
	/** Actual balance at the end of a month, null removes it */
	function istStand(mk: string, konto: 'spar' | 'depot', v: number | null): void {
		const alt = konto === 'spar' ? daten().ist : daten().istDepot;
		if ((alt?.[mk] ?? null) === v) return;
		commit((d) => {
			if (konto === 'spar') {
				if (v === null) delete d.ist[mk];
				else d.ist[mk] = v;
				return;
			}
			const stand = (d.istDepot ??= {});
			if (v === null) delete stand[mk];
			else stand[mk] = v;
			if (!Object.keys(stand).length) delete d.istDepot;
		});
	}

	/** Retirement details only exist once someone has entered something */
	function mitRente(d: FinanzDaten): Required<Pick<FinanzDaten, 'rente'>>['rente'] {
		for (const s of d.szenarien) s.rente ??= defaultRente();
		return (d.rente ??= { personen: [{ geburt: null, bis: RENTE_BIS }, { geburt: null, bis: RENTE_BIS }] });
	}
	const renteSz = () => S().rente ?? defaultRente();
	/** Age at pension start or net pension of a person (0 or 1) */
	function rentePerson(key: 'alter' | 'netto', i: number, wert: number): void {
		if (renteSz()[key][i] === wert) return;
		commit((d) => {
			mitRente(d);
			aktivesSzenario(d).rente[key][i] = wert;
		});
	}
	function renteWert(key: 'ausgaben' | 'reserve' | 'rendite', wert: number | null): void {
		if (renteSz()[key] === wert) return;
		commit((d) => {
			mitRente(d);
			Object.assign(aktivesSzenario(d).rente, { [key]: wert });
		});
	}
	/** Life expectancy, applies to all scenarios */
	function renteBis(i: number, wert: number): void {
		if ((daten().rente?.personen[i].bis ?? RENTE_BIS) === wert) return;
		commit((d) => void (mitRente(d).personen[i].bis = wert));
	}
	/** Statutory pension per person: switch, 45 contribution years and the pension already earned */
	function renteGesetzlich(key: 'gesetzlich' | 'lang45' | 'erreicht', i: number, wert: boolean | number): void {
		const r = renteSz(), leer = key === 'erreicht' ? 0 : false;
		if ((r[key]?.[i] ?? leer) === wert) return;
		commit(
			(d) => {
				mitRente(d);
				const s = aktivesSzenario(d), werte = [0, 1].map((j) => (j === i ? wert : (s.rente[key]?.[j] ?? leer)));
				renteOptionen(s.rente, { ...s.rente, [key]: werte });
			},
			key === 'gesetzlich' && wert
				? { toast: t`${personName(i + 1)}: Tragt jetzt die Rente zur Regelaltersgrenze ein, wie in der Renteninformation. Abschläge und Zuschläge rechnet der Plan für den gewählten Beginn.` }
				: {}
		);
	}
	function renteGeburt(i: number, ym: string | null): void {
		if ((daten().rente?.personen[i].geburt ?? null) === ym) return;
		const neu = !App.sim?.rp && !!ym;
		commit(
			(d) => {
				mitRente(d).personen[i].geburt = ym;
				if (neu) for (const s of d.szenarien) s.grund.bisLebensende = true; // The plan then runs to the end of life
			},
			neu ? { toast: t`Ruhestand eingerichtet. Er ist jetzt eine Zieletappe, und der Plan reicht bis zum Lebensende.` } : {}
		);
	}
	/** Spending in retirement: as in the planning or an own amount */
	function renteModus(eigen: boolean): void {
		if (eigen === (renteSz().ausgaben !== null)) return;
		const R = App.rente, e = R && !istLeer(R) ? R.erstes : null;
		const betrag = !eigen ? null : e ? Math.max(0, Math.round(e.abHeute / 50) * 50) : 3000;
		commit(
			(d) => {
				mitRente(d);
				aktivesSzenario(d).rente.ausgaben = betrag;
			},
			{ toast: betrag !== null ? t`Vorschlag: ${eur(betrag)} pro Monat, so viel wie laut Planung im ersten Rentenjahr (in heutigem Geld). Passt den Betrag an.` : t`Ausgaben im Ruhestand wieder wie in der Planung.` }
		);
	}
	const renteEntfernen = (): void =>
		commit(
			(d) => {
				delete d.rente;
				for (const s of d.szenarien) s.grund.bisLebensende = false;
			},
			{ toast: t`Ruhestand entfernt.`, undoable: true }
		);
	function personUmbenennen(w: 1 | 2, name: string): void {
		if (name === personName(w)) return;
		const namen = [personName(1), personName(2)];
		namen[w - 1] = name;
		commit((d) => void (d.personen = namen), { toast: t`Name gespeichert.` });
	}

	/* ───────── New plan ───────── */

	function einstiegFertig(roh: Record<string, string>): void {
		if (App.data) return;
		App = { ...App, view: 'ueberblick' };
		anlegen(einstiegPlan(einstiegAngaben(roh), nowIdx()), 0);
		deps.melde(t`Plan angelegt. In „Planung“ lässt sich alles verfeinern, für Kind, Wohnung, Job oder Auto gibt es dort Vorlagen.`);
	}
	function beispiel(): void {
		App = { ...App, view: 'ueberblick' };
		anlegen(normalize(beispielDaten()), 0);
		deps.melde(t`Beispieldaten geladen. Unter „Speicherort und Daten“ kannst du später alles zurücksetzen.`);
	}
	/** Another state (import, restored) instead of the current one, with one undo step */
	function standEinsetzen(d: FinanzDaten, toast: string): void {
		if (!App.data) {
			anlegen({ ...d, geaendert: jetzt() });
			deps.melde(toast);
			return;
		}
		commit(
			(dd) => {
				for (const k of Object.keys(dd)) delete (dd as unknown as Record<string, unknown>)[k];
				Object.assign(dd, d);
			},
			{ ziele: [], toast, undoable: true }
		);
		zurueck = null;
		offenSetzen([]);
	}

	return {
		getAnsicht: () => aktuell,
		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		destroy(): void {
			if (probeRaf) cancelAnimationFrame(probeRaf);
			clearTimeout(zielTimer);
		},

		// Plan
		daten: () => App.data,
		commit,
		imSzenario,
		undo,
		ersetzen,
		uebernehmen,
		anlegen,
		standEinsetzen,
		einstiegFertig,
		beispiel,

		// Selection on this device
		zeige,
		szenarioZeigen,
		vergleichMit,
		vergleichTauschen,
		vergleichLinie,
		jahrKlappen,
		jahreKlappen,
		blockKlappen,
		bloeckeKlappen,
		klappen,
		pruefAusblenden,
		pruefZeigen,
		abschlussAusblenden,
		rueckblickAusblenden,

		// Carrying over into other scenarios
		uebernahmeAnwenden,
		uebernahmeVorschlagen,
		uebernahmeNurHier: (x: OffeneUebernahme) => uebernahmeAnwenden(x, new Map()),

		// What-if and calculating from the goal
		probeTeileJetzt,
		probeSetzen,
		probeLang45,
		probeKlappen,
		probeZuruecksetzen,
		empfDurchspielen,
		zielPlanen,
		zielWaehlen,

		// Scenarios
		szenarienVoll,
		szenarioAnlegen,
		szenarioKopieren,
		probeAlsSzenario,
		zielAlsSzenario,
		szenarioUmbenennen,
		szenarioLoeschen,

		// Entries
		umschalten,
		duplizieren,
		loeschen,
		topfAufnehmen,
		buchungDuplizieren,
		buchungLoeschen,
		privatLoeschen,

		// Fields
		grund,
		bisLebensende,
		steuerAn,
		steuer,
		monat,
		istStand,
		rentePerson,
		renteWert,
		renteBis,
		renteGesetzlich,
		renteGeburt,
		renteModus,
		renteEntfernen,
		personUmbenennen,
	};
}

/** Retirement is set up but only begins after the plan ends */
export const istLeer = (R: NonNullable<RenteStand>): R is { rp: RentePlan; leer: true } => 'leer' in R && !!R.leer;
export type Ansicht = ReturnType<Sitzung['getAnsicht']>;
