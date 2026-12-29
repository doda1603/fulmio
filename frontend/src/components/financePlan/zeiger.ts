import { useEffect } from 'react';

/** Last kind of input. With a finger, the info sits above the fingertip, and fields select their content later */
let art = 'mouse';

export const mitFinger = (): boolean => art === 'touch' || art === 'pen';
export const mitMaus = (): boolean => art === 'mouse';
export const reduziert = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function useZeigerArt(): void {
	useEffect(() => {
		const merken = (ev: PointerEvent) => {
			art = ev.pointerType || 'mouse';
		};
		document.addEventListener('pointerdown', merken, true);
		return () => document.removeEventListener('pointerdown', merken, true);
	}, []);
}

/** The real target of an event; listeners on the document otherwise only see the host of the shadow DOM */
export const zielVon = (ev: Event): Element | null => {
	const t = ev.composedPath()[0];
	return t instanceof Element ? t : null;
};

/** What has focus: in the shadow DOM, document.activeElement only reports the host */
export const imFokus = (el: Element): Element | null => (el.getRootNode() as Document | ShadowRoot).activeElement;

/**
 * Selects a field's content on tapping it, so that a new number replaces the old one. With the mouse, the mouseup
 * after focus places the cursor again, so it is intercepted once and the content selected once more afterwards.
 * With a finger, only once the keyboard is up: iOS only moves a field above the keyboard while it has a cursor
 * and nothing is selected.
 */
export function inhaltMarkieren(t: HTMLInputElement): void {
	if (!t.value) return;
	const markieren = () => {
		if (imFokus(t) === t && t.selectionStart === t.selectionEnd) t.setSelectionRange(0, t.value.length);
	};
	if (mitFinger()) {
		setTimeout(markieren, 350);
		return;
	}
	t.select();
	if (!mitMaus()) return;
	const abfangen = (e: Event) => e.preventDefault();
	t.addEventListener('mouseup', abfangen, { once: true });
	setTimeout(() => t.removeEventListener('mouseup', abfangen), 400);
	setTimeout(markieren, 0);
}

/**
 * As a `ref` on the field or button that gets focus when a dialog opens. React's `autoFocus` does not
 * work: it comes before the browser opens the dialog, which then takes the first button.
 */
export function zuerst(el: HTMLElement | null): void {
	el?.setAttribute('autofocus', '');
	el?.focus();
}
