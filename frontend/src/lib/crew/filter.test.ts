import { describe, expect, it } from 'vitest';
import { coversPictures, DEFAULT_FILTER, filterLine, linesOf, type CrewFilter } from './filter';

const all: CrewFilter = { texts: true, pictures: 'all' };
const none: CrewFilter = { texts: false, pictures: 'none' };

describe('Bilder verdecken', () => {
	it('verdeckt von sich aus nur Bilder von Fremden', () => {
		expect(coversPictures(DEFAULT_FILTER, { kind: 'direct', stranger: true })).toBe(true);
		expect(coversPictures(DEFAULT_FILTER, { kind: 'direct' })).toBe(false);
		expect(coversPictures(DEFAULT_FILTER, { kind: 'text' })).toBe(false);
	});

	it('folgt der eigenen Wahl', () => {
		expect(coversPictures(all, { kind: 'text' })).toBe(true);
		expect(coversPictures(none, { kind: 'direct', stranger: true })).toBe(false);
	});

	it('lässt sie, wo jemand sie immer sehen will', () => {
		expect(coversPictures(all, { kind: 'text', show_pictures: true })).toBe(false);
		expect(coversPictures(DEFAULT_FILTER, { kind: 'direct', stranger: true, show_pictures: true })).toBe(false);
	});
});

describe('Texte', () => {
	it('sagt, was gilt', () => {
		expect(filterLine(DEFAULT_FILTER)).toBe('Verdeckt anstößige Texte und Bilder von Fremden');
		expect(filterLine({ texts: true, pictures: 'none' })).toBe('Verdeckt anstößige Texte');
		expect(filterLine({ texts: false, pictures: 'all' })).toBe('Verdeckt alle Bilder');
		expect(filterLine(none)).toBe('Aus');
	});

	it('liest eine Liste mit einem Eintrag je Zeile', () => {
		expect(linesOf(' Blödmann \n\n*quatsch*\nblödmann\n')).toEqual(['blödmann', '*quatsch*']);
	});
});
