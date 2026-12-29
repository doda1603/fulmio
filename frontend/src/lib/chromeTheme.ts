import { writable } from './store';

/**
 * The app chrome (navbar, mobile bottom bar, footer) takes its look from
 * the current route. Each theme is one block of CSS variables in
 * `styles/chrome.css`; the components only ever read the `--chrome-*` tokens.
 *
 * A module that looks different needs a route entry here and a
 * `html[data-chrome="<theme>"]` block in chrome.css — nothing in the
 * navigation or footer components.
 */
export type ChromeThemeId =
	| 'default'
	| 'cyber'
	| 'volt'
	| 'weather'
	| 'consumption'
	| 'admin'
	| 'courses'
	| 'forex'
	| 'finance';

export const CHROME_THEMES: readonly ChromeThemeId[] = [
	'default',
	'cyber',
	'volt',
	'weather',
	'consumption',
	'admin',
	'courses',
	'forex',
	'finance'
];

/**
 * Route prefix → theme. The deepest matching prefix wins, so a single
 * sub-route can step out of its area (`/shopping-list/join` keeps the old
 * blue look while the list itself uses the volt paper style).
 */
const ROUTE_THEMES: Readonly<Record<string, ChromeThemeId>> = {
	'/': 'cyber',
	'/modules': 'cyber',
	'/shopping-list': 'volt',
	'/shopping-list/join': 'default',
	'/weather': 'weather',
	'/verbrauch': 'consumption',
	'/admin': 'admin',
	'/courses': 'courses',
	'/forex': 'forex',
	'/finanzplan': 'finance'
};

function normalizePath(pathname: string): string {
	const trimmed = pathname.replace(/\/+$/, '');
	return trimmed === '' ? '/' : trimmed;
}

/** Theme for a pathname, by whole path segments. Pure, safe to unit test. */
export function chromeThemeFor(pathname: string): ChromeThemeId {
	const path = normalizePath(pathname);
	if (path === '/') return ROUTE_THEMES['/'];

	const segments = path.split('/').filter(Boolean);
	for (let i = segments.length; i > 0; i--) {
		const prefix = '/' + segments.slice(0, i).join('/');
		const theme = ROUTE_THEMES[prefix];
		if (theme) return theme;
	}
	return 'default';
}

/**
 * A page can override its route's theme for as long as it stays visible.
 * The path is part of the override, so leaving the page drops it without
 * any cleanup in the router.
 */
export interface ChromeOverride {
	path: string;
	theme: ChromeThemeId;
}

export const chromeOverride = writable<ChromeOverride | null>(null);

export function setChromeOverride(theme: ChromeThemeId | null): void {
	if (!theme || typeof window === 'undefined') {
		chromeOverride.set(null);
		return;
	}
	chromeOverride.set({ path: normalizePath(window.location.pathname), theme });
}

export function resolveChromeTheme(pathname: string, override: ChromeOverride | null): ChromeThemeId {
	const path = normalizePath(pathname);
	if (override && override.path === path) return override.theme;
	return chromeThemeFor(path);
}
