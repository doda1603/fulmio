// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_ORIGIN, APP_API_ORIGIN } from '../addresses';
import { contentSecurityPolicy, LOCAL_API, OUTSIDE } from './csp';

const SRC = join(import.meta.dirname, '..', '..');

/** Addresses that are only a link, a name or a text, the page never loads anything from them */
const ONLY_NAMED = [
	'https://www.fulmio.de', // Fulmio itself, for links from the apps
	'https://apps.apple.com', 'https://play.google.com', // where the apps get their updates
	'https://localhost', // the page in the app for Android
	'https://app', // only there to read a path with new URL()
	// Who the data comes from, on /lizenzen
	'https://open-meteo.com', 'https://www.dwd.de', 'https://www.eumetsat.int', 'https://meteoalarm.org', 'https://www.openstreetmap.org', 'https://www.geonames.org', 'https://carto.com', 'https://registry.opendata.aws', 'https://www.ncei.noaa.gov',
	'https://api.example.org', // example in a comment
	'https://github.com', 'https://openrouter.ai', 'https://artificialanalysis.ai', 'https://phosphoricons.com', 'https://schema.org'
];

function* sources(folder: string): Generator<string> {
	for (const entry of readdirSync(folder, { withFileTypes: true })) {
		const path = join(folder, entry.name);
		if (entry.isDirectory()) {
			if (entry.name !== '__tests__') yield* sources(path);
		} else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) yield path;
	}
}

const directive = (policy: string, name: string) => policy.split('; ').find((part) => part.startsWith(`${name} `))!.split(' ').slice(1);

describe('contentSecurityPolicy', () => {
	it('kennt jeden fremden Dienst, den der Quelltext nennt', () => {
		const known = new Set([API_ORIGIN, APP_API_ORIGIN, ...OUTSIDE, ...ONLY_NAMED]);
		const missing: string[] = [];
		for (const path of sources(SRC)) {
			// The script for Scriptable runs in another app
			if (path.endsWith('widgetScript.ts')) continue;
			for (const [origin] of readFileSync(path, 'utf8').matchAll(/https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*/g)) if (!known.has(origin)) missing.push(`${origin} in ${path.slice(SRC.length)}`);
		}
		expect(missing).toEqual([]);
	});

	it('nennt nur Dienste, die es im Quelltext noch gibt', () => {
		const all = [...sources(SRC)].filter((path) => !path.endsWith('csp.ts')).map((path) => readFileSync(path, 'utf8')).join('\n');
		expect([...OUTSIDE, API_ORIGIN, LOCAL_API].filter((origin) => !all.includes(origin))).toEqual([]);
	});

	it('lässt keine eingeschleusten Skripte laufen', () => {
		const policy = contentSecurityPolicy();
		expect(directive(policy, 'script-src')).toEqual(["'self'"]);
		expect(directive(policy, 'object-src')).toEqual(["'none'"]);
		expect(policy).not.toMatch(/unsafe-eval|\*/);
		expect(policy).not.toContain('"');
	});

	it('erlaubt die API samt Live-Verbindung, bei einem eigenen Server nur dessen', () => {
		const connect = (api?: string) => directive(contentSecurityPolicy(api), 'connect-src');
		expect(connect()).toEqual(expect.arrayContaining([API_ORIGIN, API_ORIGIN.replace('https', 'wss')]));
		// The apps name their own address, and only that one
		const app = connect(APP_API_ORIGIN);
		expect(app).toEqual(expect.arrayContaining([APP_API_ORIGIN, APP_API_ORIGIN.replace('https', 'wss')]));
		expect(app).not.toContain(API_ORIGIN);
		const own = connect('https://api.example.org:8443/api');
		expect(own).toEqual(expect.arrayContaining(['https://api.example.org:8443', 'wss://api.example.org:8443']));
		expect(own.join(' ')).not.toContain(API_ORIGIN);
	});
});
