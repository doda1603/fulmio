import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEGAL_PAGES, missingIn, operatorFrom } from './operator';

const full = {
	VITE_LEGAL_NAME: 'Erika Mustermann',
	VITE_LEGAL_STREET: 'Heidestraße 17',
	VITE_LEGAL_CITY: '51147 Köln',
	VITE_LEGAL_REGION: 'Frankfurt',
	VITE_LEGAL_DATABASE: 'Beispiel GmbH, Deutschland',
	VITE_LEGAL_BACKUPS: '14 Tage'
};

describe('Angaben für die Rechtstexte', () => {
	it('sind erst vollständig, wenn alles Nötige da ist, die Telefonnummer ist freiwillig', () => {
		expect(missingIn(operatorFrom(full))).toEqual([]);
		expect(missingIn(operatorFrom({ ...full, VITE_LEGAL_NAME: '  ' }))).toEqual(['Vor- und Nachname']);
		expect(missingIn(operatorFrom({}))).toHaveLength(6);
	});

	it('können je Sprache anders lauten', () => {
		const env = { ...full, VITE_LEGAL_BACKUPS_EN: '14 days' };
		expect(operatorFrom(env, 'en').backups).toBe('14 days');
		expect(operatorFrom(env, 'de').backups).toBe('14 Tage');
		expect(operatorFrom(env, 'en').region).toBe('Frankfurt');
	});

	it('stehen alle in der Vorlage und nie im Code', () => {
		const example = readFileSync(resolve(process.cwd(), '.env.example'), 'utf8');
		for (const key of [...Object.keys(full), 'VITE_LEGAL_PHONE']) expect(example).toMatch(new RegExp(`^${key}=$`, 'm'));
	});

	it('haben für jede Seite eine Adresse im Router', () => {
		const router = readFileSync(resolve(process.cwd(), 'src/router.tsx'), 'utf8');
		for (const { href } of LEGAL_PAGES) expect(router).toContain(`'${href}'`);
	});
});
