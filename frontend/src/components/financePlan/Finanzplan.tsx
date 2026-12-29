import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { KATEGORIEN_STANDARD, KONTEN_STANDARD, type FinanzDaten } from '$lib/financePlan/model';
import { anzeigeName } from '$lib/financePlan/namen';
import { locale } from '$lib/i18n/language';
import { FensterHost } from './fenster';
import { Kopfzeile, type Darstellung } from './Kopfzeile';
import { MeldungenBox } from './meldungen';
import type { Finanzplan as Plan } from './plan';
import { TippBox } from './tipp';
import { UebernahmeLeiste } from './UebernahmeLeiste';
import { UiContext, type FpUi } from './ui';
import { useAbgleich, useKnopfZurueck, useTastaturPlatz, useTasten } from './useSeite';
import { useStand } from './useStand';
import { FpView } from './views/FpView';
import { eigene } from './views/stile';
import { useZeigerArt } from './zeiger';

/** Everything in the Shadow DOM: header, the selected tab, messages, panel and dialog */
export function Finanzplan({ plan, geladen, onDunkel }: { plan: Plan; geladen: boolean; onDunkel: (dunkel: boolean) => void }) {
	const { sitzung, speicher, fenster, meldungen, tun } = plan;
	const ansicht = useSyncExternalStore(sitzung.subscribe, sitzung.getAnsicht);
	const status = useStand(speicher.status);
	const ui: FpUi = { ...ansicht, tun, speicherFehler: status.bereit ? status.fehler : null };

	const haupt = useRef<HTMLElement>(null), leiste = useRef<HTMLDivElement>(null);
	const [darstellung, wechseln] = useDarstellung(onDunkel, tun.melde);
	const leisteHoehe = useHoehe(leiste, ui.uebernahmen);
	const knopfWeg = useKnopfZurueck();
	useZeigerArt();
	useAbgleich(plan);
	useTasten(plan, haupt);
	useTastaturPlatz(haupt);
	useAbschlussLink(plan, !!ui.App.data);

	return (
		<UiContext value={ui}>
			<Kopfzeile status={status} darstellung={darstellung} onDarstellung={wechseln} />
			<main id="view" tabIndex={-1} ref={haupt} className={leisteHoehe ? 'sa-ueb-platz' : undefined} style={leisteHoehe ? eigene({ '--sa-ueb-h': `${leisteHoehe}px` }) : undefined}>
				{(ui.App.data || geladen) && <FpView ui={ui} />}
			</main>
			<a
				className={`sa-home${knopfWeg ? ' sa-weg' : ''}${leisteHoehe ? ' sa-ueb-an' : ''}`}
				href="/"
				aria-label={t`Zu Fulmio`}
				title={t`Zu Fulmio`}
				onClick={(ev) => {
					ev.preventDefault();
					void tun.zurApp();
				}}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
					<rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
					<rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
					<rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
					<rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" />
				</svg>
			</a>
			<TippBox />
			{/* Messages sit above the bar */}
			<MeldungenBox meldungen={meldungen} unten={leisteHoehe ? `calc(${leisteHoehe + 28}px + env(safe-area-inset-bottom))` : undefined} />
			<UebernahmeLeiste ref={leiste} />
			<FensterHost stand={fenster.panel} id="drawer" klasse="drawer" zu={fenster.panelZu} />
			<FensterHost stand={fenster.dialog} id="modal" klasse="modal" zu={fenster.dialogZu} />
			{ui.App.data && <Vorschlaege data={ui.App.data} />}
		</UiContext>
	);
}

const DARSTELLUNGEN: Darstellung[] = ['auto', 'hell', 'dunkel'];
const DARSTELLUNG_KEY = 'finanzplan:theme';
const systemDunkel = () => window.matchMedia('(prefers-color-scheme: dark)');

export function gemerkteDarstellung(): Darstellung {
	try {
		const wahl = localStorage.getItem(DARSTELLUNG_KEY) as Darstellung | null;
		return wahl && DARSTELLUNGEN.includes(wahl) ? wahl : 'auto';
	} catch {
		return 'auto';
	}
}
export const istDunkel = (d: Darstellung): boolean => d === 'dunkel' || (d === 'auto' && systemDunkel().matches);

/** Light, dark or like the system; applies only to the finance plan on this device */
function useDarstellung(onDunkel: (dunkel: boolean) => void, melde: (text: string) => void): [Darstellung, () => void] {
	const [darstellung, setDarstellung] = useState(gemerkteDarstellung);
	const melden = useEffectEvent(() => void onDunkel(istDunkel(darstellung)));
	useEffect(() => melden(), [darstellung]);
	useEffect(() => {
		const system = systemDunkel(), geaendert = () => melden();
		system.addEventListener('change', geaendert);
		return () => system.removeEventListener('change', geaendert);
	}, []);

	function wechseln() {
		const neu = DARSTELLUNGEN[(DARSTELLUNGEN.indexOf(darstellung) + 1) % 3];
		try {
			localStorage.setItem(DARSTELLUNG_KEY, neu);
		} catch {
			// then applies only until closing
		}
		setDarstellung(neu);
		melde({ auto: t`Darstellung folgt jetzt dem System.`, hell: t`Helle Darstellung.`, dunkel: t`Dunkle Darstellung.` }[neu]);
	}
	return [darstellung, wechseln];
}

/** Height of the carry-over bar, 0 without it: that much room the content below needs */
function useHoehe(ref: RefObject<HTMLElement | null>, inhalt: unknown): number {
	const [hoehe, setHoehe] = useState(0);
	const messen = useEffectEvent(() => setHoehe(ref.current?.offsetHeight ?? 0));
	useLayoutEffect(() => messen(), [inhalt]);
	useEffect(() => {
		const nochmal = () => messen();
		window.addEventListener('resize', nochmal);
		return () => window.removeEventListener('resize', nochmal);
	}, []);
	return hoehe;
}

/** From the push notification (#monatsabschluss): opens once the plan is open and nothing else is in the way */
function useAbschlussLink({ fenster, tun }: Plan, da: boolean): void {
	const nachsehen = useEffectEvent(() => {
		if (location.hash !== '#monatsabschluss' || !da || fenster.offen()) return;
		history.replaceState(history.state, '', location.pathname + location.search);
		tun.abschlussPanel();
	});
	useEffect(() => nachsehen(), [da]);
	useEffect(() => {
		const los = () => nachsehen();
		window.addEventListener('hashchange', los);
		const abDialog = fenster.dialog.subscribe(los);
		return () => {
			window.removeEventListener('hashchange', los);
			abDialog();
		};
	}, [fenster]);
}

/** Suggestions for category and account: the usual ones and everything that already occurs, in the words of the page */
function Vorschlaege({ data }: { data: FinanzDaten }) {
	const posten = data.szenarien.flatMap((s) => s.posten);
	const liste = (standard: string[], eigene: (string | undefined)[]) => [...new Set([...standard, ...eigene.filter((x) => x !== undefined && x !== '')].map((x) => anzeigeName(x!)))].sort((a, b) => a.localeCompare(b, locale));
	return (
		<>
			<datalist id="kategorien">
				{liste(KATEGORIEN_STANDARD, posten.map((p) => p.kategorie)).map((k) => (
					<option key={k} value={k} />
				))}
			</datalist>
			<datalist id="konten">
				{liste(KONTEN_STANDARD, posten.map((p) => p.konto)).map((k) => (
					<option key={k} value={k} />
				))}
			</datalist>
		</>
	);
}
