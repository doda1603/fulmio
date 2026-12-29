import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SpeicherStatus } from '$lib/financePlan/speicher';
import { Markenzeichen } from './Rosette';
import { useUi, type ViewName } from './ui';
import { Zeichen, type ZeichenName } from './Zeichen';

const REITER: { view: ViewName; label: string }[] = [
	{ view: 'ueberblick', label: 'Überblick' },
	{ view: 'planung', label: 'Planung' },
	{ view: 'konten', label: 'Überweisungen' },
	{ view: 'ruecklagen', label: 'Rücklagen' },
	{ view: 'etappen', label: 'Zieletappen' },
	{ view: 'rente', label: 'Rente' },
	{ view: 'monate', label: 'Monat für Monat' },
];

export type Darstellung = 'auto' | 'hell' | 'dunkel';
const DARSTELLUNG: Record<Darstellung, { zeichen: ZeichenName; label: string }> = {
	auto: { zeichen: 'auto', label: 'Darstellung: wie das System' },
	hell: { zeichen: 'sun', label: 'Darstellung: hell' },
	dunkel: { zeichen: 'moon', label: 'Darstellung: dunkel' },
};

export function Kopfzeile({ status, darstellung, onDarstellung }: { status: SpeicherStatus; darstellung: Darstellung; onDarstellung: () => void }) {
	const { App, tun } = useUi();
	const d = DARSTELLUNG[darstellung], s = statusText(status, !!App.data);
	return (
		<header className="topbar">
			<button type="button" className="brand" aria-label="Finanzplan, zum Überblick" onClick={() => App.data && tun.zeige({ view: 'ueberblick' })}>
				<Markenzeichen />
				<span className="wordmark">Finanzplan</span>
			</button>
			<Reiter />
			<div className="top-actions">
				<button className="status-pill" type="button" data-state={s.state} title={s.title} aria-label={s.txt} onClick={tun.speicherDialog}>
					<span className="dot" />
					<span className="txt">{s.txt}</span>
					<span className="kurz">{s.kurz}</span>
				</button>
				<button className="icon-btn" type="button" title={`${d.label} (klicken zum Wechseln)`} aria-label={d.label} onClick={onDarstellung}>
					<Zeichen name={d.zeichen} />
				</button>
			</div>
		</header>
	);
}

function statusText(s: SpeicherStatus, plan: boolean): { state: string; txt: string; kurz: string; title: string } {
	const gleich = (state: string, txt: string, title = '') => ({ state, txt, kurz: txt, title });
	if (s.modus === 'laedt') return gleich('busy', 'Wird geladen');
	if (s.modus === 'gesperrt') return gleich('action', 'Gesperrt', 'Zum Öffnen wird das Finanzplan-Passwort gebraucht');
	if (s.fehler) return { state: 'warn', txt: 'Speichern fehlgeschlagen', kurz: 'Fehler', title: s.fehler };
	const title = 'Verschlüsselt in Fulmio gespeichert' + (s.andere.length ? ', geteilt mit ' + s.andere.join(', ') : '');
	if (s.speichert || s.offen) return gleich('busy', 'Speichert …', title);
	if (!plan) return gleich('ok', 'Bereit', title);
	const um = s.gespeichertUm ? ' um ' + s.gespeichertUm.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
	return { state: 'ok', txt: 'Verschlüsselt gespeichert' + um, kurz: 'Gespeichert', title };
}

/** The tabs. If not all fit in the row, the active one is kept in view, and the edge is soft where there is more */
function Reiter() {
	const { App, tun } = useUi();
	const nav = useRef<HTMLDivElement>(null);
	const [kante, setKante] = useState('');
	const { view } = App, da = !!App.data;

	function messen() {
		const n = nav.current;
		if (!n) return;
		const max = n.scrollWidth - n.clientWidth;
		setKante(max > 1 ? (n.scrollLeft > 2 ? 'l' : '') + (n.scrollLeft < max - 2 ? 'r' : '') : '');
	}
	useLayoutEffect(() => {
		const n = nav.current!, aktiv = n.querySelector('.tab[aria-selected="true"]');
		if (aktiv && n.scrollWidth > n.clientWidth + 1) {
			const leiste = n.getBoundingClientRect(), tab = aktiv.getBoundingClientRect();
			if (tab.left < leiste.left + 36) n.scrollLeft += tab.left - leiste.left - 36;
			else if (tab.right > leiste.right - 36) n.scrollLeft += tab.right - leiste.right + 36;
		}
	}, [view, da]);
	useEffect(() => {
		const n = nav.current!;
		const beobachter = new ResizeObserver(messen); // also reports right at the start
		beobachter.observe(n);
		return () => beobachter.disconnect();
	}, []);

	return (
		<div className="tabs" role="tablist" aria-label="Bereiche" ref={nav} data-fade={kante || undefined} onScroll={messen}>
			{REITER.map((r) => (
				<button key={r.view} className="tab" role="tab" type="button" aria-selected={r.view === view} disabled={!da} style={da ? undefined : { visibility: 'hidden' }} onClick={() => tun.ansicht(r.view)}>
					{r.label}
				</button>
			))}
		</div>
	);
}
