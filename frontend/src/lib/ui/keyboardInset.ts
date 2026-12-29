import { inApp } from '../native/shell';

/**
 * Where the on-screen keyboard is. Phones lay the keyboard over the page without
 * resizing it (iOS always, Chrome on Android by default): `position: fixed` keeps
 * measuring from the full height, so a bar at the bottom ends up behind the keys.
 * Only `visualViewport` knows the part that is still visible.
 */
export interface ViewportMetrics {
	/** Height of the layout viewport, `window.innerHeight` */
	layoutHeight: number;
	/** Height of the visual viewport */
	height: number;
	/** How far the browser has pushed the visible part down inside the layout viewport */
	offsetTop: number;
	scale: number;
}

/** Browser bars come and go with less than this, a keyboard never does. */
export const KEYBOARD_MIN_PX = 80;

/** Pinch zoom shrinks the visual viewport as well and must not count as a keyboard. */
const MAX_SCALE = 1.02;

/** Whether a keyboard covers part of the page, however the browser has moved the rest. */
export function isKeyboardOpen(metrics: ViewportMetrics): boolean {
	if (metrics.scale > MAX_SCALE) return false;
	return metrics.layoutHeight - metrics.height >= KEYBOARD_MIN_PX;
}

/**
 * Distance in px from the bottom edge of the layout viewport up to the visible
 * part, which is what `bottom` of a fixed element needs to sit right above the
 * keyboard. Gets smaller when the browser pans the page up to show a focused
 * field (`offsetTop`), down to 0 when the visible part reaches the bottom edge.
 */
export function keyboardInsetOf(metrics: ViewportMetrics): number {
	if (!isKeyboardOpen(metrics)) return 0;
	return Math.max(0, Math.round(metrics.layoutHeight - metrics.height - metrics.offsetTop));
}

/** How much of the layout viewport the keyboard takes, wherever the browser moved the rest. */
export function keyboardHeightOf(metrics: ViewportMetrics): number {
	if (!isKeyboardOpen(metrics)) return 0;
	return Math.round(metrics.layoutHeight - metrics.height);
}

/**
 * How far to scroll so that something between `top` and `bottom` lies inside the
 * band from `bandTop` to `bandBottom`. All four in the same coordinates. 0 if it
 * is inside already; too tall for the band, its top wins.
 */
export function revealDelta(top: number, bottom: number, bandTop: number, bandBottom: number): number {
	if (top < bandTop) return top - bandTop;
	if (bottom > bandBottom) return Math.min(bottom - bandBottom, top - bandTop);
	return 0;
}

const HEIGHT_KEY = 'ui:keyboard-height';
/**
 * Share of the screen a phone keyboard takes, until the real height has been seen once. Rather too much
 * in the app: there is no browser bar in between, and with a few pixels too little iOS moves the page.
 */
const HEIGHT_GUESS = inApp ? 0.5 : 0.46;

/**
 * Height fixed elements measure from. In the app for iOS `innerHeight` shrinks with the keyboard as soon
 * as the page has moved, and it looked as if there was none. The height of the document stays.
 */
export const layoutHeight = (): number => (inApp ? Math.max(window.innerHeight, document.documentElement.clientHeight) : window.innerHeight);

function expectedHeight(): number {
	try {
		const stored = Number(localStorage.getItem(HEIGHT_KEY));
		if (stored >= KEYBOARD_MIN_PX && stored < layoutHeight()) return stored;
	} catch {}
	return Math.round(layoutHeight() * HEIGHT_GUESS);
}

/** Input types that take the focus without bringing up a keyboard. */
const KEYLESS_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

function typingHasFocus(): boolean {
	const element = document.activeElement;
	if (!(element instanceof HTMLElement)) return false;
	if (element.isContentEditable || element instanceof HTMLTextAreaElement) return true;
	return element instanceof HTMLInputElement && !KEYLESS_INPUTS.has(element.type);
}

/**
 * For `ref`. Keeps CSS variables on the node up to date:
 * `--kb` (see `keyboardInsetOf`), `--vv-top` and `--vv-height` (the visible part
 * inside the layout viewport) and `--kb-expected`, the height the keyboard had
 * last time, for making room before it opens. The attribute `data-keyboard` is
 * set while a keyboard is open. Without `visualViewport` nothing is set, so
 * every use needs a fallback: `var(--kb, 0px)`, `var(--vv-height, 100dvh)`.
 *
 * The keyboard only counts while a text field has the focus. iOS reports the
 * new size when the keyboard has finished sliding away; until then a bar placed
 * with `--kb` would hang in mid-air. The field loses the focus right away.
 */
export function keyboardInset(element: HTMLElement | null): void | (() => void) {
	if (!element) return;
	const node = element;
	const viewport = window.visualViewport;
	if (!viewport) return;

	let frame = 0;
	let expected = expectedHeight();
	node.style.setProperty('--kb-expected', `${expected}px`);

	function apply() {
		frame = 0;
		const metrics: ViewportMetrics = {
			layoutHeight: layoutHeight(),
			height: viewport!.height,
			offsetTop: viewport!.offsetTop,
			scale: viewport!.scale
		};
		const open = isKeyboardOpen(metrics) && typingHasFocus();
		node.style.setProperty('--kb', `${open ? keyboardInsetOf(metrics) : 0}px`);
		node.style.setProperty('--vv-top', `${open ? Math.max(0, Math.round(metrics.offsetTop)) : 0}px`);
		node.style.setProperty('--vv-height', `${Math.round(open ? metrics.height : metrics.layoutHeight)}px`);
		node.toggleAttribute('data-keyboard', open);

		const height = keyboardHeightOf(metrics);
		if (open && height !== expected) {
			expected = height;
			node.style.setProperty('--kb-expected', `${height}px`);
			try {
				localStorage.setItem(HEIGHT_KEY, String(height));
			} catch {}
		}
	}

	// iOS fires a burst of scroll events while it pans; one update per frame is enough.
	// The frame also lets the focus settle when it moves from one field to the next.
	function schedule() {
		if (!frame) frame = requestAnimationFrame(apply);
	}

	viewport.addEventListener('resize', schedule);
	viewport.addEventListener('scroll', schedule);
	window.addEventListener('resize', schedule);
	document.addEventListener('focusin', schedule);
	document.addEventListener('focusout', schedule);
	apply();

	return () => {
		if (frame) cancelAnimationFrame(frame);
		viewport.removeEventListener('resize', schedule);
		viewport.removeEventListener('scroll', schedule);
		window.removeEventListener('resize', schedule);
		document.removeEventListener('focusin', schedule);
		document.removeEventListener('focusout', schedule);
	};
}

/** Room kept around a field that is brought into view: its label above, a hint below. */
const FIELD_GAP_PX = 28;
/** Until iOS has done its own scrolling after the focus moved. */
const FOCUS_SETTLE_MS = 120;

/**
 * For `ref`, the part of a sheet that scrolls: keeps the field with the focus in view while the
 * keyboard is open. iOS scrolls to a tapped field at once, but the sheet only shrinks
 * when the keyboard is there, and the field ended up below its edge. Moving on with the
 * arrows above the keys, iOS does not know the head of the sheet and cuts the field off.
 */
export function keepFieldVisible(element: HTMLElement | null): void | (() => void) {
	if (!element) return;
	const node = element;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function reveal() {
		const field = document.activeElement;
		if (!field || !node.contains(field) || !typingHasFocus()) return;
		const band = node.getBoundingClientRect();
		const rect = field.getBoundingClientRect();
		node.scrollTop += revealDelta(rect.top - FIELD_GAP_PX, rect.bottom + FIELD_GAP_PX, band.top, band.bottom);
	}

	// Without a keyboard the browser does fine, and a click must not move the page.
	function onFocus() {
		if (!node.closest('[data-keyboard]')) return;
		clearTimeout(timer);
		timer = setTimeout(reveal, FOCUS_SETTLE_MS);
	}

	const observer = new ResizeObserver(reveal);
	observer.observe(node);
	node.addEventListener('focusin', onFocus);
	return () => {
		clearTimeout(timer);
		observer.disconnect();
		node.removeEventListener('focusin', onFocus);
	};
}
