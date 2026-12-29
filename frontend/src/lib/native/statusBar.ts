import { SystemBars, SystemBarsStyle } from '@capacitor/core';

/** Red, green and blue from what getComputedStyle says, null for anything it cannot read. */
export function rgbOf(color: string): [number, number, number] | null {
	const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
	if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as [number, number, number];
	const parts = /^rgba?\(([^)]+)\)$/.exec(color.trim())?.[1].split(/[\s,/]+/).map(Number);
	return parts && parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) ? [parts[0], parts[1], parts[2]] : null;
}

/** Whether text on this colour has to be white. */
export function isDark([r, g, b]: [number, number, number]): boolean {
	return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.55;
}

/**
 * Colour somebody sees through the background of an element, null if it lets through what is behind.
 * Of a gradient the first one counts, the clock stands at its beginning.
 */
export function groundOf({ backgroundImage, backgroundColor }: Pick<CSSStyleDeclaration, 'backgroundImage' | 'backgroundColor'>): [number, number, number] | null {
	for (const [text] of [...backgroundImage.matchAll(/rgba?\([^)]+\)/g), [backgroundColor]]) {
		const alpha = /^rgba\(.*[,/]\s*([\d.]+)\)$/.exec(text)?.[1];
		const color = rgbOf(text);
		if (color && Number(alpha ?? 1) >= 0.5) return color;
		// Only the first colour of a gradient lies below the clock
		if (backgroundImage !== 'none') break;
	}
	return null;
}

/** Whether it is dark below the clock right now. */
function groundIsDark(): boolean {
	for (const element of document.elementsFromPoint(innerWidth / 4, 2)) {
		if (element instanceof HTMLCanvasElement) return true; // the landscape of the weather page, dark in both themes
		const color = groundOf(getComputedStyle(element));
		if (color) return isDark(color);
	}
	return document.documentElement.classList.contains('dark');
}

/** Clock and battery stay readable on every page: white on dark, black on light. */
export function followGround(): void {
	let last: boolean | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function look() {
		const dark = groundIsDark();
		if (dark === last) return;
		last = dark;
		// Dark means a dark ground, so white signs
		void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
	}
	function soon() {
		clearTimeout(timer);
		timer = setTimeout(look, 120);
	}

	new MutationObserver(soon).observe(document.documentElement, { attributes: true });
	new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
	window.addEventListener('scroll', soon, { passive: true });
	window.addEventListener('resize', soon);
	look();
}
