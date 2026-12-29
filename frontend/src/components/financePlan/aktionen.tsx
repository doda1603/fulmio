import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { percent } from '$lib/i18n/format';
import { locale } from '$lib/i18n/language';
import type { Anfrage } from '$lib/financePlan/anfrage';
import { parseDatenText, serialize } from '$lib/financePlan/datenFile';
import { download } from '$lib/financePlan/download';
import { eur, idxToYm, monthLong, yearOf, ymToIdx } from '$lib/financePlan/format';
import { EIGENES_KONTO, istTopf, normalize, type Art, type Buchung, type BuchungsArt, type DepotPlan, type Etappe, type Kredit, type PersonNr, type Posten, type PrivatAusgabe, type Vermoegenswert } from '$lib/financePlan/model';
import { monatswerteCsv } from '$lib/financePlan/csv';
import { probeName } from '$lib/financePlan/probe';
import type { HebelKey } from '$lib/financePlan/empfindlichkeit';
import type { ListenArt, OffeneUebernahme, Sitzung, ViewName } from '$lib/financePlan/sitzung';
import type { Speicher } from '$lib/financePlan/speicher';
import { planFilterLeer, type Treffer } from '$lib/financePlan/suche';
import type { VorlageArt } from '$lib/financePlan/vorlagen';
import { zielName, type ZielHebelKey } from '$lib/financePlan/ziel';
import { roomOnTop } from '$lib/ui/roomOnTop';
import { Bestaetigen, TextEingabe, type Rueckfrage, type Textfrage } from './dialoge/Dialog';
import { SpeicherDialog } from './dialoge/Speicher';
import { Suche } from './dialoge/Suche';
import { SzenarioDialog, UebernahmeDialog } from './dialoge/Szenarien';
import { TopfLoeschen, topfFrage } from './dialoge/TopfLoeschen';
import type { Fenster } from './fenster';
import type { Meldungen } from './meldungen';
import { AbschlussPanel } from './panels/Abschluss';
import { BuchungPanel, buchbareToepfe } from './panels/Buchung';
import { DepotPanel } from './panels/Depot';
import { DepotPlanPanel } from './panels/DepotPlan';
import { EtappePanel } from './panels/Etappe';
import { KreditPanel } from './panels/Kredit';
import { PostenPanel } from './panels/Posten';
import { PrivatPanel } from './panels/Privat';
import { RueckblickPanel } from './panels/Rueckblick';
import { VorlagePanel } from './panels/Vorlage';
import { WertPanel } from './panels/Wert';
import { reduziert } from './zeiger';

/** "Monatsabschluss" reminder: request and enable push on this device */
export interface Erinnerungspush {
	status(): Promise<{ enabled: boolean; others: number }>;
	enable(): Promise<void>;
}

/** What a panel for a new item starts with */
export interface PostenVorgabe {
	art?: Art;
	einmalig?: boolean;
	/** a pot in the reserves account */
	topf?: boolean;
	name?: string;
	konto?: string;
	person?: PersonNr;
	start?: string;
}
export interface BuchungVorgabe {
	art?: BuchungsArt;
	topf?: string;
	von?: string;
	betrag?: number | null;
	datum?: string;
}

export interface AktionenDeps {
	sitzung: Sitzung;
	speicher: Speicher;
	fenster: Fenster;
	meldungen: Meldungen;
	/** Shadow root: this is where the fields are that something jumps to */
	root: ParentNode;
	navigate(path: string): void;
	push?: Erinnerungspush;
	/** For everything outside the plan (reminder) */
	anfrage: Anfrage;
}

export type Aktionen = ReturnType<typeof createAktionen>;

/** Everything you can do in the finance plan: the actions of the session and whatever needs a window */
export function createAktionen({ sitzung, speicher, fenster, meldungen, root, navigate, push, anfrage }: AktionenDeps) {
	const jetzt = sitzung.getAnsicht;
	const S = () => jetzt().S();
	const daten = () => jetzt().App.data!;

	/* ───────── Questions ───────── */

	const bestaetigen = async (frage: Rueckfrage): Promise<boolean> => (await fenster.frage<boolean>((antworte) => <Bestaetigen {...frage} antworte={antworte} />)) ?? false;
	const fragen = (frage: Textfrage): Promise<string | null> => fenster.frage<string>((antworte) => <TextEingabe {...frage} antworte={antworte} />);
	const panel = (inhalt: ReactNode, klasse?: string) => fenster.oeffnePanel(inhalt, klasse);

	/* ───────── Switching and jumping ───────── */

	function ansicht(view: ViewName): void {
		sitzung.zeige({ view });
		window.scrollTo(0, 0);
	}
	/** Brings a field (`data-feld`) to the middle and puts the focus in it as soon as it is there */
	function springeZu(feld: string): void {
		const el = root.querySelector<HTMLElement>(`[data-feld="${CSS.escape(feld)}"]`);
		el?.scrollIntoView({ block: 'center' });
		el?.focus({ preventScroll: true });
	}
	function zumFeld(view: ViewName, feld: string, change: Parameters<Sitzung['zeige']>[0] = {}): void {
		flushSync(() => sitzung.zeige({ ...change, view }));
		window.scrollTo(0, 0);
		springeZu(feld);
	}
	/** The button of a notice in "Plan prüfen": to where this can be changed */
	function pruefGehe(id: string): void {
		const d = jetzt().pruefen(), z = d && [...d.offen, ...d.weg].find((x) => x.id === id)?.ziel;
		if (!z) return;
		const { App } = jetzt();
		switch (z.art) {
			case 'monate':
				// eslint-disable-next-line lingui/no-unlocalized-strings -- an id
				sitzung.zeige({ monthYear: 'alle', openYears: new Set([...(App.openYears ?? []), yearOf(z.mi!)]) });
				return ansicht('monate');
			case 'inflation':
			case 'rendite':
			case 'steuer':
				return zumFeld('planung', z.art, { zu: { ...App.zu, grund: false } });
			case 'etappe-add':
				return etappePanel(null);
			case 'depot':
				return depotPanel();
			case 'abschluss':
				return abschlussPanel();
			case 'etappen':
			case 'rente':
				return ansicht(z.art);
			case 'ohne-konto':
				sitzung.zeige({ planFilter: { ...planFilterLeer(), konto: '-' } });
				return ansicht('planung');
			default:
				return ansicht('planung');
		}
	}
	function empfDurchspielen(key: HebelKey, v: number): void {
		flushSync(() => sitzung.empfDurchspielen(key, v));
		const block = root.querySelector('.sa-probe-block');
		if (block) window.scrollTo({ top: block.getBoundingClientRect().top + window.scrollY - 110 - roomOnTop(), behavior: reduziert() ? 'auto' : 'smooth' });
	}
	/** Show the bookings of a pot and scroll there, empty for all */
	function rlFilter(id: string): void {
		flushSync(() => sitzung.zeige({ rlFilter: id }));
		if (id) root.querySelector('#rlBuchungen')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}
	function trefferOeffnen(treffer: Treffer): void {
		const sz = S(), { App } = jetzt();
		const finde = <T extends { id: string }>(liste: readonly T[] | undefined, dann: (x: T) => void) => {
			const x = liste?.find((y) => y.id === treffer.id);
			if (x) dann(x);
		};
		if (treffer.art === 'posten') finde(sz.posten, (p) => postenPanel(p, istTopf(p) ? { topf: true } : {}));
		else if (treffer.art === 'kredit') finde(sz.kredite, kreditPanel);
		else if (treffer.art === 'wert') finde(sz.werte, wertPanel);
		else if (treffer.art === 'etappe') finde(sz.etappen, etappePanel);
		else if (treffer.art === 'buchung') finde(daten().ruecklagen.buchungen, (b) => buchungPanel(b));
		// Note: go to the month in "Monat für Monat", with the year expanded and the field focused
		// eslint-disable-next-line lingui/no-unlocalized-strings -- an id
		else zumFeld('monate', `notiz-${treffer.id}`, { monthYear: 'alle', nurEreignisse: false, openYears: new Set([...(App.openYears ?? []), yearOf(ymToIdx(treffer.id))]) });
	}

	/* ───────── Panels ───────── */

	const postenPanel = (p: Posten | null, vorgabe: PostenVorgabe = {}) => panel(<PostenPanel p={p} vorgabe={vorgabe} />);
	function buchungPanel(b: Buchung | null, vorgabe: BuchungVorgabe = {}): void {
		if (buchbareToepfe(jetzt(), b).length) return panel(<BuchungPanel b={b} vorgabe={vorgabe} />);
		meldungen.melde(t`Leg zuerst einen Topf an.`);
		postenPanel(null, { topf: true });
	}
	const privatPanel = (p: PrivatAusgabe | null, who: '1' | '2') => panel(<PrivatPanel p={p} who={who} />);
	const kreditPanel = (k: Kredit | null) => panel(<KreditPanel k={k} />);
	const wertPanel = (w: Vermoegenswert | null) => panel(<WertPanel w={w} />);
	const etappePanel = (e: Etappe | null) => panel(<EtappePanel e={e} />);
	const depotPanel = () => panel(<DepotPanel />);
	const depotPlanPanel = (p: DepotPlan | null) => panel(<DepotPlanPanel p={p} />);
	const abschlussPanel = (mk?: string) => panel(<AbschlussPanel mk={mk} />);
	/** without a year: the one selected in the "Monat für Monat" tab, otherwise the one a review is currently worthwhile for */
	function rueckblickPanel(jahr?: number): void {
		const { App } = jetzt();
		panel(<RueckblickPanel jahr={jahr ?? (App.view === 'monate' && App.monthYear !== 'alle' ? +App.monthYear : undefined)} />, 'sa-rb-panel');
	}
	const vorlagePanel = (art?: VorlageArt) => panel(<VorlagePanel art={art} />);
	/** Personal money is missing in the month shown: create it as an expense of the person from their own account, starting this month */
	const privatGeldPanel = (who: '1' | '2') =>
		postenPanel(null, { art: 'ausgabe', name: t`Persönliches Geld ${jetzt().personName(who)}`, konto: EIGENES_KONTO, person: who, start: idxToYm(jetzt().kontoMonat()) });

	/** A pot with history is dissolved instead of simply deleted */
	function loeschen(art: ListenArt, id: string): void {
		const p = art === 'posten' ? S().posten.find((x) => x.id === id) : undefined;
		if (p && istTopf(p) && topfFrage(jetzt(), p) !== 'keine') fenster.zeigeDialog(<TopfLoeschen p={p} />);
		else sitzung.loeschen(art, id);
	}

	/* ───────── Scenarios ───────── */

	async function szenarioHinzufuegen(): Promise<void> {
		if (sitzung.szenarienVoll()) return;
		const name = await fragen({
			titel: t`Neues Szenario`,
			label: t`Name`,
			wert: t`Variante ${daten().szenarien.length + 1}`,
			ok: t`Anlegen`,
			text: <p>{t`Das neue Szenario startet als Kopie von „${S().name}“. So kannst du einzelne Werte ändern und beide Verläufe im Überblick vergleichen.`}</p>,
		});
		if (name) sitzung.szenarioKopieren(name);
	}
	async function probeAlsSzenario(): Promise<void> {
		const teile = sitzung.probeTeileJetzt(), src = S().name;
		if (sitzung.szenarienVoll() || !teile.length) return;
		const name = await fragen({
			titel: t`Als Szenario anlegen`,
			label: t`Name`,
			wert: probeName(S(), teile),
			ok: t`Anlegen`,
			text: (
				<p>
					{t`Das neue Szenario ist eine Kopie von „${src}“ mit diesen Änderungen: ${teile.join(', ')}.`} {t`„${src}“ selbst bleibt, wie es ist.`}
				</p>
			),
		});
		if (name) sitzung.probeAlsSzenario(name);
	}
	/** A way to the target as a new scenario: the same copy that was computed (earlier retirement including the lever) */
	async function zielAlsSzenario(key: ZielHebelKey): Promise<void> {
		const { ergebnis: e, rechnet } = jetzt().ziel.state, h = !rechnet && e ? e.hebel.find((x) => x.key === key) : undefined;
		if (!e || !h?.sz || h.wert === null || sitzung.szenarienVoll()) return;
		const zahl = (x: number) => x.toLocaleString(locale, { maximumFractionDigits: 1 }), src = S().name, sz = h.sz;
		const einnahme = t`Mehr zurücklegen`; // called like this in $lib/financePlan/ziel
		const was = {
			sparen: t`${eur(h.wert)} im Monat mehr zurückgelegt (als Einnahme „${einnahme}“ bis ${monthLong(e.beginn - 1)})`,
			ausgaben: t`${percent(zahl(h.wert))} weniger Ausgaben, auch im Ruhestand`,
			rendite: plural(h.wert, { one: `${zahl(h.wert)} Punkt mehr Rendite`, other: `${zahl(h.wert)} Punkten mehr Rendite` }),
		}[h.key];
		const satz = e.jahre
			? plural(-e.jahre, { one: `Das neue Szenario ist eine Kopie von „${src}“ mit Ruhestand # Jahr früher und ${was}.`, other: `Das neue Szenario ist eine Kopie von „${src}“ mit Ruhestand # Jahre früher und ${was}.` })
			: t`Das neue Szenario ist eine Kopie von „${src}“ mit ${was}.`;
		const name = await fragen({
			titel: t`Als Szenario anlegen`,
			label: t`Name`,
			wert: zielName(e, h),
			ok: t`Anlegen`,
			text: (
				<p>
					{satz} {t`„${src}“ selbst bleibt, wie es ist.`}
				</p>
			),
		});
		if (name) sitzung.zielAlsSzenario(name, sz);
	}

	async function personUmbenennen(w: 1 | 2): Promise<void> {
		const name = await fragen({ titel: t`Name ändern`, label: t`Name für Person ${w}`, wert: jetzt().personName(w) });
		if (name) sitzung.personUmbenennen(w, name);
	}
	async function renteEntfernen(): Promise<void> {
		const ok = await bestaetigen({
			titel: t`Ruhestand nicht mehr planen?`,
			ok: t`Entfernen`,
			gefahr: true,
			text: t`Geburtsmonate und Lebenserwartung werden gelöscht, die Zieletappe „Rente“ verschwindet, und Gehälter laufen in der Planung wieder ohne Ende weiter. Das gilt für alle Szenarien. Mit Cmd+Z lässt sich das rückgängig machen.`,
		});
		if (ok) sitzung.renteEntfernen();
	}

	/* ───────── Files ───────── */

	function csvHerunterladen(): void {
		const { App } = jetzt();
		download(t`Finanzplan ${S().name} Monatswerte.csv`.replace(/[^\p{L}\p{N} ._-]/gu, ''), monatswerteCsv(App.sim!, App.rl), 'text/csv');
	}
	function planHerunterladen(): void {
		download('daten.js', serialize(daten()), 'text/javascript');
		meldungen.melde(t`daten.js heruntergeladen. Die Datei ist nicht verschlüsselt, bewahre sie gut auf.`);
	}
	function importieren(): void {
		const feld = document.createElement('input');
		feld.type = 'file';
		feld.accept = '.js,.json,application/json,text/javascript';
		feld.onchange = () => {
			if (feld.files?.[0]) void dateiLesen(feld.files[0]);
		};
		feld.click();
	}
	async function dateiLesen(datei: File): Promise<void> {
		try {
			const d = normalize(parseDatenText(await datei.text())), posten = d.szenarien.reduce((n, s) => n + s.posten.length, 0);
			const inhalt = { szenarien: plural(d.szenarien.length, { one: '# Szenario', other: '# Szenarien' }), posten: plural(posten, { one: '# Posten', other: '# Posten' }) };
			const ok = await bestaetigen({
				titel: t`Daten übernehmen?`,
				ok: t({ message: 'Übernehmen', context: 'data from a file' }),
				text: (
					<p>
						<Trans>
							<b>{datei.name}</b> enthält {inhalt.szenarien} mit {inhalt.posten}. Der aktuelle Stand wird ersetzt; mit ⌘Z bzw. Strg+Z kannst du das rückgängig machen.
						</Trans>
					</p>
				),
			});
			if (ok) speicher.einsetzen(d, t`Daten importiert.`);
		} catch (e) {
			meldungen.melde(t`Import nicht möglich: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/** ⌘S: saves immediately and says how it went */
	async function jetztSpeichern(): Promise<void> {
		await speicher.flush();
		const s = speicher.status.state;
		meldungen.melde(s.fehler ? t`Speichern hat nicht geklappt: ${s.fehler}` : s.speichert || s.offen ? t`Wird gespeichert …` : t`Gespeichert.`);
	}
	/** Back to Fulmio as soon as pending changes are saved */
	async function zurApp(): Promise<void> {
		const { offen, speichert, bereit } = speicher.status.state;
		if ((offen || speichert) && bereit) await speicher.flush();
		navigate('/');
	}

	return {
		...sitzung,
		melde: meldungen.melde,
		bestaetigen,
		panelZu: fenster.panelZu,
		dialogZu: fenster.dialogZu,

		ansicht,
		pruefGehe,
		empfDurchspielen,
		rlFilter,
		trefferOeffnen,

		postenPanel,
		buchungPanel,
		privatPanel,
		privatGeldPanel,
		kreditPanel,
		wertPanel,
		etappePanel,
		depotPanel,
		depotPlanPanel,
		abschlussPanel,
		rueckblickPanel,
		vorlagePanel,
		loeschen,
		/** Remove an item from the shown scenario, also a pot. `ziele`: already decided, otherwise the bar asks */
		postenEntfernen: (id: string, ziele?: string[]) => sitzung.loeschen('posten', id, ziele),

		einstiegFertig(roh: Record<string, string>): void {
			sitzung.einstiegFertig(roh);
			window.scrollTo(0, 0);
		},
		suche: (): void => {
			if (daten() && !fenster.offen()) fenster.zeigeDialog(<Suche />);
		},
		speicherDialog: () => fenster.zeigeDialog(<SpeicherDialog speicher={speicher} />),
		szenarioMenue: () => fenster.zeigeDialog(<SzenarioDialog sz={S()} />),
		uebernahmeWaehlen: (x: OffeneUebernahme) => fenster.zeigeDialog(<UebernahmeDialog x={x} />),
		szenarioHinzufuegen,
		probeAlsSzenario,
		zielAlsSzenario,
		personUmbenennen,
		renteEntfernen,

		csvHerunterladen,
		planHerunterladen,
		importieren,
		jetztSpeichern,
		erneutSpeichern: speicher.erneutSpeichern,
		zurApp,
		push,
		anfrage,
	};
}
