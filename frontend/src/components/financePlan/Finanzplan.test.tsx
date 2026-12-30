import { newAccountKey } from '$lib/account/secrets';
import type { Konto } from '$lib/financePlan/speicher';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { act, StrictMode, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Finanzplan } from './Finanzplan';
import { createFinanzplan, type Finanzplan as Plan } from './plan';

/*
 * The whole finance plan in jsdom, as FinancePlan.tsx mounts it: React in the Shadow DOM, a server that only
 * remembers the encrypted plan. jsdom knows nothing about sizes, charts and appearance, only a browser checks those.
 */

const API = 'http://api.test';
let log: string[], plan: Plan, wurzel: Root, root: ShadowRoot;
const fehler = vi.fn(), navigiert = vi.fn();

const alle = <T extends Element = HTMLElement>(selector: string, in_: ParentNode = root) => [...in_.querySelectorAll<T>(selector)];
const finde = <T extends Element = HTMLElement>(selector: string, in_: ParentNode = root) => {
	const el = in_.querySelector<T>(selector);
	if (!el) throw new Error(`Nicht da: ${selector}`);
	return el;
};
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const knopf = (name: string, in_: ParentNode = root) => {
	const el = alle('button', in_).find((b) => b.getAttribute('aria-label') === name || text(b) === name);
	if (!el) throw new Error(`Kein Knopf „${name}“`);
	return el;
};
/** Field with this label */
const feld = (label: string, in_: ParentNode = root) => {
	const el = alle('label, .field', in_).find((l) => text(l).startsWith(label))?.querySelector<HTMLInputElement>('input, textarea, select');
	if (!el) throw new Error(`Kein Feld „${label}“`);
	return el;
};
const tu = (was: () => void) => act(async () => was());
const klick = (name: string, in_?: ParentNode) => tu(() => knopf(name, in_).click());
/** Like the browser: set and report the value, then leave the field */
const tippe = (el: HTMLInputElement, wert: string, verlassen = false) =>
	tu(() => {
		el.focus();
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, wert);
		el.dispatchEvent(new Event('input', { bubbles: true }));
		if (verlassen) el.blur();
	});
const absenden = (selector: string) => tu(() => finde<HTMLFormElement>(selector).requestSubmit());
const taste = (key: string, mehr: KeyboardEventInit = {}) => tu(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...mehr })));
const reiter = (name: string) => tu(() => alle('.tab').find((t) => text(t) === name)!.click());
const bis = (was: () => unknown) => act(() => vi.waitUntil(was, { timeout: 10_000 }));
const inhalt = () => text(finde('#view'));

beforeEach(() => {
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
	localStorage.clear();
	history.replaceState(null, '', '/finanzplan');
	log = [];
	fehler.mockClear();
	navigiert.mockClear();
	vi.spyOn(console, 'error').mockImplementation(fehler);
	vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
	vi.stubGlobal('scrollTo', () => {});
	vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
	let version = 0;
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		const method = init?.method ?? 'GET';
		log.push(`${method} ${String(url).replace(API, '')}`);
		if (method === 'PUT') version++;
		return Response.json(method === 'PUT' ? { id: 'plan', version } : { plan: null });
	});
	HTMLCanvasElement.prototype.getContext = () => null;
	HTMLDialogElement.prototype.showModal = function () { this.open = true; };
	HTMLDialogElement.prototype.close = function () {
		this.open = false;
		this.dispatchEvent(new Event('close'));
	};
	Element.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
	await act(async () => wurzel.unmount());
	plan.destroy();
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** Somebody who has signed in and has a recovery code */
const konto = { schluessel: async () => ({ key: await kontoKey, fruehere: [], mitCode: true }) } as unknown as Konto;
const kontoKey = newAccountKey();

/** Mount: whoever has signed in sees the onboarding right away, nobody is asked for anything */
async function oeffne() {
	const host = document.body.appendChild(document.createElement('div'));
	root = host.attachShadow({ mode: 'open' });
	plan = createFinanzplan({ root, apiBaseUrl: API, getToken: () => 'token', userId: 'konto', konto, navigate: navigiert, onSessionExpired() {} });
	const start: { fertig?: () => void } = {};
	function Seite() {
		const [geladen, setGeladen] = useState(false);
		start.fertig = () => setGeladen(true);
		return createPortal(<Finanzplan plan={plan} geladen={geladen} onDunkel={() => {}} />, root);
	}
	wurzel = createRoot(document.createElement('div'));
	await act(async () => wurzel.render(<StrictMode><I18nProvider i18n={i18n}><Seite /></I18nProvider></StrictMode>));
	const gestartet = plan.speicher.start();
	await act(async () => {
		await gestartet;
		start.fertig!();
	});
}
async function mitBeispiel() {
	await oeffne();
	await klick('Mit Beispieldaten ansehen');
}

describe('Finanzplan', () => {
	it('zeigt jeden Reiter mit den Beispieldaten', async () => {
		await oeffne();
		expect(inhalt()).toContain('Wohin entwickelt sich euer Geld?');
		await klick('Mit Beispieldaten ansehen');
		const erwartet = {
			Überblick: 'Wohin das Geld geht', Planung: 'Regelmäßige Einnahmen', Überweisungen: 'Was auf jedem Konto ankommen muss', Rücklagen: 'Noch kein Rücklagenkonto',
			Zieletappen: 'Eigenkapital Immobilie', Rente: 'Wann könnt ihr in Rente gehen?', 'Monat für Monat': 'Alle Felder speichern beim Verlassen.',
		};
		for (const [name, satz] of Object.entries(erwartet)) {
			await reiter(name);
			expect(inhalt()).toContain(satz);
			expect(text(finde('.tab[aria-selected="true"]'))).toBe(name);
		}
		expect(fehler).not.toHaveBeenCalled();
	}, 30_000);

	it('baut aus den Angaben im Einstieg den Plan', async () => {
		await oeffne();
		const eingabe = () => finde<HTMLInputElement>('.sa-ein-form label input');
		await tu(() => finde('.welcome .btn.primary').click());
		await tippe(eingabe(), 'Anna');
		await absenden('.sa-ein-form');
		await tippe(eingabe(), '12.000');
		await absenden('.sa-ein-form');
		await tippe(eingabe(), '3000');
		await absenden('.sa-ein-form');
		await klick('Zurück');
		expect(eingabe().value).toBe('3000');
		for (let i = 0; i < 3; i++) await absenden('.sa-ein-form');
		await reiter('Planung');
		expect(feld('Startkapital').value).toBe('12.000');
		expect(fehler).not.toHaveBeenCalled();
	}, 30_000);

	it('lässt Regler beim Ziehen stehen und stellt sie nur beim Zurücksetzen zurück', async () => {
		await mitBeispiel();
		await tu(() => alle('button').find((b) => text(b).startsWith('Schnell durchspielen'))!.click());
		const regler = finde<HTMLInputElement>('input[type=range]');
		await tippe(regler, '1.5');
		await bis(() => root.querySelector('.legend .sa-probe'));
		expect(finde('input[type=range]')).toBe(regler);
		expect(regler.value).toBe('1.5');
		await klick('Zurücksetzen');
		await bis(() => !root.querySelector('.legend .sa-probe'));
		expect(regler.value).toBe('0');
		expect(fehler).not.toHaveBeenCalled();
	}, 30_000);

	it('ändert einen Posten im Panel, speichert und nimmt es mit der Tastatur zurück', async () => {
		await mitBeispiel();
		await reiter('Planung');
		const name = () => plan.sitzung.daten()!.szenarien[0].posten[0].name, vorher = name();
		await tu(() => finde(`[aria-label^="${vorher}"][aria-label*="bearbeiten"], .row-item`).click());
		await bis(() => finde<HTMLDialogElement>('#drawer').open);
		await tippe(feld('Bezeichnung', finde('#drawer')), 'Neuer Name');
		await absenden('#drawer form');
		expect(finde<HTMLDialogElement>('#drawer').open).toBe(false);
		expect(name()).toBe('Neuer Name');
		expect(inhalt()).toContain('Neuer Name');
		await bis(() => log.filter((x) => x.startsWith('PUT')).length >= 2);
		await taste('z', { metaKey: true });
		expect(name()).toBe(vorher);
		expect(inhalt()).not.toContain('Neuer Name');
		expect(fehler).not.toHaveBeenCalled();
	}, 30_000);

	it('sucht mit der Tastatur, aber nur ohne offenes Fenster', async () => {
		await mitBeispiel();
		await taste('/');
		expect(finde<HTMLDialogElement>('#modal').open).toBe(true);
		const eingabe = finde('#modal input');
		await taste('k', { metaKey: true });
		expect(finde('#modal input')).toBe(eingabe);
		await tu(() => finde<HTMLDialogElement>('#modal').close());
		expect(root.querySelector('#modal input')).toBeNull();
	}, 30_000);

	it('öffnet den Monatsabschluss über den Link aus der Erinnerung und räumt die Adresse auf', async () => {
		await mitBeispiel();
		await act(async () => {
			location.hash = '#monatsabschluss';
			window.dispatchEvent(new Event('hashchange'));
		});
		expect(location.hash).toBe('');
		expect(finde('#toasts, #drawer').getRootNode()).toBe(root);
		// The sample plan starts this month: either there is already something to close, or the notice appears
		expect(text(finde('#drawer')) + text(finde('#toasts'))).toMatch(/Monatsabschluss|Abschließen lässt sich ein Monat/);
	}, 30_000);

	it('speichert Offenes, bevor es zu Fulmio geht, und nimmt beim Verlassen seine Listener mit', async () => {
		await mitBeispiel();
		await tu(() => finde('.sa-home').click());
		await bis(() => navigiert.mock.calls.length > 0);
		expect(navigiert).toHaveBeenCalledWith('/');
		// A save that was already running goes on, leaving does not wait for it
		await bis(() => log.filter((x) => x.startsWith('PUT')).length >= 2);
		await act(async () => wurzel.unmount());
		const vorher = plan.sitzung.daten();
		await taste('z', { metaKey: true });
		expect(plan.sitzung.daten()).toBe(vorher);
		expect(root.childNodes).toHaveLength(0);
	}, 30_000);
});
