import { useEffect, useEffectEvent, useState, type RefObject } from 'react';
import { layoutHeight } from '$lib/ui/keyboardInset';
import type { Finanzplan } from './plan';
import { imFokus } from './zeiger';

/* What the finance plan has to do with the browser window: saving on leave, keys, phone keyboard, back button */

/** When to check for changes and save */
export function useAbgleich({ speicher, sitzung }: Finanzplan): void {
	useEffect(() => {
		const { signal, abort } = steuerung();
		const zu = { signal };
		window.addEventListener('focus', () => void speicher.nachsehen(), zu);
		window.addEventListener('online', speicher.online, zu);
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') void speicher.nachsehen();
			else if (speicher.status.state.offen) void speicher.flush();
		}, zu);
		window.addEventListener('beforeunload', (ev) => {
			if (speicher.abgeben()) ev.preventDefault();
		}, zu);
		window.addEventListener('storage', (ev) => {
			if (ev.key !== 'auth_token' && ev.key !== null) return;
			let da = true;
			try {
				da = !!localStorage.getItem('auth_token');
			} catch {
				// locked storage
			}
			if (!da) speicher.abgemeldet();
		}, zu);
		const takt = setInterval(() => {
			if (document.visibilityState === 'visible') speicher.takt();
		}, 60_000);
		return () => {
			abort();
			clearInterval(takt);
		};
	}, [speicher, sitzung]);
}
function steuerung() {
	const c = new AbortController();
	return { signal: c.signal, abort: () => c.abort() };
}

/** ⌘K or / searches, ⌘S saves, ⌘Z undoes */
export function useTasten({ fenster, sitzung, speicher, tun }: Finanzplan, wurzel: RefObject<HTMLElement | null>): void {
	const taste = useEffectEvent((ev: KeyboardEvent) => {
		const befehl = ev.metaKey || ev.ctrlKey, k = ev.key.toLowerCase(), da = !!sitzung.daten() && !fenster.offen();
		const im = (wurzel.current && imFokus(wurzel.current)?.tagName) ?? '';
		if (befehl && !ev.shiftKey && k === 'k' && da) {
			ev.preventDefault();
			tun.suche();
		} else if (ev.key === '/' && !befehl && !ev.altKey && da && !['INPUT', 'TEXTAREA', 'SELECT'].includes(im)) {
			ev.preventDefault();
			tun.suche();
		} else if (befehl && k === 's') {
			ev.preventDefault();
			if (speicher.status.state.bereit) void tun.jetztSpeichern();
			else tun.speicherDialog();
		} else if (befehl && k === 'z' && !ev.shiftKey && da && !['INPUT', 'TEXTAREA'].includes(im)) {
			ev.preventDefault();
			sitzung.undo();
		}
	});
	useEffect(() => {
		const horchen = (ev: KeyboardEvent) => taste(ev);
		document.addEventListener('keydown', horchen);
		return () => document.removeEventListener('keydown', horchen);
	}, []);
}

/**
 * As a web app on the home screen, iOS lays the keyboard over the page without moving it: a centered dialog would
 * have its field underneath, and in the edit panel save and cancel would disappear. While the keyboard is open and a
 * field in it has focus, both fit themselves into the visible area: the dialog moves to its top edge, the panel
 * becomes as tall as that area, header and footer stay put, only the content scrolls.
 */
export function useTastaturPlatz(wurzel: RefObject<HTMLElement | null>): void {
	useEffect(() => {
		const vv = window.visualViewport, el = wurzel.current!;
		if (!vv) return;
		const schatten = el.getRootNode() as ShadowRoot;
		let zuletzt: Element | null = null;
		const mitTastatur = (d: HTMLDialogElement) => {
			const feld = schatten.activeElement;
			return d.open && !!feld && d.contains(feld) && /^(INPUT|TEXTAREA|SELECT)$/.test(feld.tagName) && layoutHeight() - vv.height > 120;
		};
		const platzieren = () => {
			const dialog = schatten.querySelector<HTMLDialogElement>('#modal'), panel = schatten.querySelector<HTMLDialogElement>('#drawer');
			if (!dialog || !panel) return;
			const hoch = Math.round(vv.height), oben = Math.round(vv.offsetTop), imDialog = mitTastatur(dialog), imPanel = mitTastatur(panel);
			// In the app the clock is at the top; in the browser there is nothing there
			const luft = 'max(12px, env(safe-area-inset-top, 0px))';
			Object.assign(dialog.style, imDialog ? { marginTop: `calc(${oben}px + ${luft})`, marginBottom: 'auto', maxHeight: `calc(${hoch - 12}px - ${luft})`, overflowY: 'auto' } : { marginTop: '', marginBottom: '', maxHeight: '', overflowY: '' });
			Object.assign(panel.style, imPanel ? { marginTop: `${oben}px`, height: `${hoch}px`, maxHeight: `${hoch}px` } : { marginTop: '', height: '', maxHeight: '' });
			panel.toggleAttribute('data-tastatur', imPanel);
			// Keep the focused field visible in the now smaller area (once per field)
			const feld = imDialog || imPanel ? schatten.activeElement : null;
			if (feld && feld !== zuletzt) requestAnimationFrame(() => feld.scrollIntoView({ block: 'nearest' }));
			zuletzt = feld;
		};
		const { signal, abort } = steuerung();
		const spaeter = () => setTimeout(platzieren, 60);
		vv.addEventListener('resize', platzieren, { signal });
		vv.addEventListener('scroll', platzieren, { signal });
		document.addEventListener('focusin', spaeter, { signal });
		document.addEventListener('focusout', spaeter, { signal });
		return abort;
	}, [wurzel]);
}

/**
 * The button back to Fulmio lies over the content (switches, axes). So, like Safari's bars, it shows briefly on
 * opening and after that only when you scroll up a bit, and goes away again after a short time.
 * It stays permanently only where it covers nothing: at the end of the page and on wide screens next to the content.
 */
export function useKnopfZurueck(): boolean {
	const [weg, setWeg] = useState(false);
	useEffect(() => {
		let zuletzt = window.scrollY, timer: ReturnType<typeof setTimeout> | undefined;
		const amEnde = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 8;
		const frei = () => (window.innerWidth - 1320) / 2 + 36 >= 72 || amEnde();
		const zeigen = (ms: number) => {
			setWeg(false);
			clearTimeout(timer);
			if (ms && !frei()) timer = setTimeout(() => setWeg(!frei()), ms);
		};
		const { signal, abort } = steuerung();
		window.addEventListener('scroll', () => {
			const y = window.scrollY;
			if (amEnde()) zeigen(0);
			else if (y < zuletzt - 6) zeigen(2500);
			else if (y > zuletzt + 6 && !frei()) {
				clearTimeout(timer);
				setWeg(true);
			}
			zuletzt = y;
		}, { passive: true, signal });
		window.addEventListener('resize', () => frei() && zeigen(0), { signal });
		timer = setTimeout(() => setWeg(!frei()), 3500);
		return () => {
			abort();
			clearTimeout(timer);
		};
	}, []);
	return weg;
}
