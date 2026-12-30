import { describe, expect, it } from 'vitest';
import { passwordIssue } from './passwordRules';

describe('Neue Passwörter', () => {
	it.each([
		['kurz', 'short'], ['geheim123', 'short'], ['  neun12345  ', 'short'],
		['passwort123', 'common'], ['Passwort2026!', 'common'], ['P@ssw0rt!!!', 'common'], ['Hallo12345', 'common'], ['schalke1904', 'common'], ['iloveyou123', 'common'], ['hallohallo', 'common'], ['München2026', 'common'],
		['1234567890', 'simple'], ['aaaaaaaaaaaa', 'simple'], ['abcabcabcabc', 'common'], ['0987654321', 'simple'], ['1111111112', 'simple'], ['qwertzuiop', 'common'], ['asdfghjkl1', 'common'], ['12345678901234', 'simple']
	])('lehnt „%s“ ab', (password, issue) => expect(passwordIssue(password)).toBe(issue));

	it.each(['Tasse Regen Fahrrad', 'mein hund heißt paul', 'x7#Kq9!mZ2', 'tomatensuppe', 'Schalke gewinnt nie wieder', 'correct horse', 'ичтозаслово'])('nimmt „%s“', (password) => expect(passwordIssue(password)).toBeNull());

	it('erkennt den eigenen Namen darin', () => {
		expect(passwordIssue('Annabell2026', 'annabell')).toBe('name');
		expect(passwordIssue('4nn4b3ll!!!!', 'Annabell')).toBe('name');
		expect(passwordIssue('annabell mag tomaten', 'annabell')).toBeNull();
		expect(passwordIssue('Lokomotive bei Nacht', 'lo')).toBeNull();
	});
});
