import { describe, expect, it } from 'vitest';
import { computerOf, desktopWay, whereItIs } from './desktopInstall';

const chrome = (system: string, more = '') => `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36${more}`;
const WINDOWS = 'Windows NT 10.0; Win64; x64';
const MAC = 'Macintosh; Intel Mac OS X 10_15_7';
const LINUX = 'X11; Linux x86_64';
const safari = (version: string) => `Mozilla/5.0 (${MAC}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Safari/605.1.15`;
const firefox = (system: string) => `Mozilla/5.0 (${system}; rv:148.0) Gecko/20100101 Firefox/148.0`;
const way = (userAgent: string) => desktopWay(userAgent, 'www.fulmio.de/computer');

describe('desktopWay', () => {
	it.each([
		['Chrome auf Windows', chrome(WINDOWS), 'chrome'],
		['Chrome auf dem Mac', chrome(MAC), 'chrome'],
		['Chromium auf Linux', chrome(LINUX), 'chrome'],
		['Chromebook', chrome('X11; CrOS x86_64 14541.0.0'), 'chrome'],
		['Edge', chrome(WINDOWS, ' Edg/159.0.0.0'), 'edge'],
		['Safari', safari('27.2'), 'safari'],
		['Safari, das es noch nicht kann', safari('16.6'), 'switch'],
		['Opera', chrome(WINDOWS, ' OPR/125.0.0.0'), 'switch'],
		['Firefox', firefox(WINDOWS), 'switch'],
		['etwas Unbekanntes', 'Mozilla/5.0', 'switch']
	])('erkennt %s', (_, userAgent, kind) => {
		expect(way(userAgent).kind).toBe(kind);
	});

	it('schickt zu einem Browser, den es auf dem Computer gibt, und nennt die Adresse', () => {
		const first = (userAgent: string) => way(userAgent).steps[0].text;
		expect(first(firefox(WINDOWS))).toContain('Edge');
		expect(first(firefox(MAC))).toContain('Safari');
		expect(first(firefox(LINUX))).toContain('Chromium');
		expect(way(firefox(LINUX)).steps[1].text).toContain('www.fulmio.de/computer');
	});

	it('schickt ein altes Safari nicht zu sich selbst', () => {
		expect(way(safari('16.6')).steps[0].text).toMatch(/^Öffne Chrome/);
	});

	it('sagt bei jedem Browser, der es kann, was ohne Symbol oder Eintrag hilft', () => {
		for (const userAgent of [chrome(WINDOWS), chrome(WINDOWS, ' Edg/159.0.0.0'), safari('27.2')]) expect(way(userAgent).hint).toBeTruthy();
	});
});

it('nennt den Ort, an dem Fulmio danach liegt', () => {
	expect(whereItIs(computerOf(chrome(WINDOWS)))).toContain('Startmenü');
	expect(whereItIs(computerOf(chrome(MAC)))).toContain('Programmen');
	expect(way(chrome(WINDOWS)).steps.at(-1)!.text).toContain('Startmenü');
});
