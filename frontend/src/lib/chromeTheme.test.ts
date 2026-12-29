import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	CHROME_THEMES,
	chromeThemeFor,
	resolveChromeTheme,
	type ChromeThemeId
} from './chromeTheme';

describe('chromeThemeFor', () => {
	it('gives the dashboard and module selection the cyberpunk chrome', () => {
		expect(chromeThemeFor('/')).toBe('cyber');
		expect(chromeThemeFor('/modules')).toBe('cyber');
		expect(chromeThemeFor('/modules/')).toBe('cyber');
	});

	it('maps each module area to its own look', () => {
		const cases: [string, ChromeThemeId][] = [
			['/shopping-list', 'volt'],
			['/shopping-list/abc', 'volt'],
			['/weather', 'weather'],
			['/verbrauch', 'consumption'],
			['/admin', 'admin'],
			['/admin/finanzplan', 'admin'],
			['/courses', 'courses'],
			['/forex', 'forex'],
			['/finanzplan', 'finance']
		];
		for (const [path, theme] of cases) {
			expect(chromeThemeFor(path), path).toBe(theme);
		}
	});

	it('lets a deeper prefix win over its parent area', () => {
		expect(chromeThemeFor('/shopping-list/join')).toBe('default');
		expect(chromeThemeFor('/shopping-list/join/ABCD-1234')).toBe('default');
	});

	it('matches whole segments only and falls back to the default look', () => {
		expect(chromeThemeFor('/shopping-lists')).toBe('default');
		expect(chromeThemeFor('/unbekannt')).toBe('default');
	});
});

describe('resolveChromeTheme', () => {
	it('prefers an override for the current path only', () => {
		const override = { path: '/weather', theme: 'cyber' as ChromeThemeId };
		expect(resolveChromeTheme('/weather', override)).toBe('cyber');
		expect(resolveChromeTheme('/weather/', override)).toBe('cyber');
		expect(resolveChromeTheme('/shopping-list', override)).toBe('volt');
		expect(resolveChromeTheme('/weather', null)).toBe('weather');
	});
});

describe('chrome.css', () => {
	const css = readFileSync(resolve(process.cwd(), 'src/styles/chrome.css'), 'utf8');

	it('defines a token block for every theme', () => {
		expect(css).toContain(':root');
		for (const theme of CHROME_THEMES) {
			if (theme === 'default') continue;
			expect(css, theme).toMatch(new RegExp(`html\\[[^\\]]*data-chrome=["']${theme}["']`));
		}
	});

	it('gives every theme the full set of tokens through :root defaults', () => {
		const needed = [
			'--chrome-page-bg',
			'--chrome-top-bg',
			'--chrome-bottom-bg',
			'--chrome-footer-bg',
			'--chrome-card-bg',
			'--chrome-border',
			'--chrome-ink',
			'--chrome-dim',
			'--chrome-faint',
			'--chrome-accent',
			'--chrome-accent-soft',
			'--chrome-hover',
			'--chrome-focus',
			'--chrome-action-from',
			'--chrome-action-to',
			'--chrome-action-ink',
			'--chrome-danger',
			'--chrome-danger-soft',
			'--chrome-font',
			'--chrome-label-font',
			'--chrome-label-size',
			'--chrome-label-weight',
			'--chrome-label-transform',
			'--chrome-label-tracking',
			'--chrome-brand-font',
			'--chrome-brand-weight',
			'--chrome-brand-style',
			'--chrome-brand-transform',
			'--chrome-brand-tracking',
			'--chrome-brand-from',
			'--chrome-brand-to',
			'--chrome-radius',
			'--chrome-chip-radius',
			'--chrome-clip',
			'--chrome-blur',
			'--chrome-shadow',
			'--chrome-card-shadow',
			'--chrome-active-shadow'
		];
		const root = css.slice(css.indexOf(':root'), css.indexOf('html.dark'));
		for (const token of needed) {
			expect(root, token).toContain(`${token}:`);
		}
	});
});
