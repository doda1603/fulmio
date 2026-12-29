import { t } from '@lingui/core/macro';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SpeicherStatus } from '$lib/financePlan/speicher';
import { locale } from '$lib/i18n/language';
import { Markenzeichen } from './Rosette';
import { useUi, type ViewName } from './ui';
import { Zeichen, type ZeichenName } from './Zeichen';

const REITER: { view: ViewName; label: string }[] = [
	{ view: 'ueberblick', label: t`Überblick` },
	{ view: 'planung', label: t`Planung` },
	{ view: 'konten', label: t`Überweisungen` },
	{ view: 'ruecklagen', label: t`Rücklagen` },
	{ view: 'etappen', label: t`Zieletappen` },
	{ view: 'rente', label: t({ message: 'Rente', context: 'tab' }) },
	{ view: 'monate', label: t`Monat für Monat` },
];

export type Darstellung = 'auto' | 'hell' | 'dunkel';
const DARSTELLUNG: Record<Darstellung, { zeichen: ZeichenName; label: string }> = {
	auto: { zeichen: 'auto', label: t`Darstellung: wie das System` },
	hell: { zeichen: 'sun', label: t`Darstellung: hell` },
	dunkel: { zeichen: 'moon', label: t`Darstellung: dunkel` },
};

export function Kopfzeile({ status, darstellung, onDarstellung }: { status: SpeicherStatus; darstellung: Darstellung; onDarstellung: () => void }) {
	const { App, tun } = useUi();
	const d = DARSTELLUNG[darstellung], s = statusText(status, !!App.data);
	return (
		<header className="topbar">
			<button type="button" className="brand" aria-label={t`Finanzplan, zum Überblick`} onClick={() => App.data && tun.zeige({ view: 'ueberblick' })}>
				<Markenzeichen />
				<span className="wordmark">{t`Finanzplan`}</span>
			</button>
			<Reiter />
			<div className="top-actions">
				<button className="status-pill" type="button" data-state={s.state} title={s.title} aria-label={s.txt} onClick={tun.speicherDialog}>
					<span className="dot" />
					<span className="txt">{s.txt}</span>
					<span className="kurz">{s.kurz}</span>
				</button>
				<button className="icon-btn" type="button" title={t`${d.label} (klicken zum Wechseln)`} aria-label={d.label} onClick={onDarstellung}>
					<Zeichen name={d.zeichen} />
				</button>
			</div>
		</header>
	);
}

function statusText(s: SpeicherStatus, plan: boolean): { state: string; txt: string; kurz: string; title: string } {
	const gleich = (state: string, txt: string, title = '') => ({ state, txt, kurz: txt, title });
	if (s.modus === 'laedt') return gleich('busy', t`Wird geladen`);
	if (s.modus === 'gesperrt') return gleich('action', t({ message: 'Gesperrt', context: 'finance plan' }), t`Zum Öffnen wird das Finanzplan-Passwort gebraucht`);
	if (s.fehler) return { state: 'warn', txt: t`Speichern fehlgeschlagen`, kurz: t`Fehler`, title: s.fehler };
	const title = s.andere.length ? t`Verschlüsselt in Fulmio gespeichert, geteilt mit ${s.andere.join(', ')}` : t`Verschlüsselt in Fulmio gespeichert`;
	if (s.speichert || s.offen) return gleich('busy', t`Speichert …`, title);
	if (!plan) return gleich('ok', t({ message: 'Bereit', context: 'finance plan' }), title);
	const um = s.gespeichertUm?.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
	return { state: 'ok', txt: um ? t`Verschlüsselt gespeichert um ${um}` : t`Verschlüsselt gespeichert`, kurz: t`Gespeichert`, title };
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
		<div className="tabs" role="tablist" aria-label={t`Bereiche`} ref={nav} data-fade={kante || undefined} onScroll={messen}>
			{REITER.map((r) => (
				<button key={r.view} className="tab" role="tab" type="button" aria-selected={r.view === view} disabled={!da} style={da ? undefined : { visibility: 'hidden' }} onClick={() => tun.ansicht(r.view)}>
					{r.label}
				</button>
			))}
		</div>
	);
}
