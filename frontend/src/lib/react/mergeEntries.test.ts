import { describe, expect, it } from 'vitest';
import { mergeEntries, type ListEntry } from './mergeEntries';

const self = (item: string) => item;
const start = (...items: string[]): ListEntry<string>[] => items.map((item) => ({ key: item, item, open: true, isNew: false }));
/** "a -b +c": b on its way out, c new. */
const read = (entries: ListEntry<string>[]) => entries.map(({ item, open, isNew }) => (open ? (isNew ? `+${item}` : item) : `-${item}`)).join(' ');

describe('mergeEntries', () => {
	it('lässt Entferntes an seiner Stelle stehen, bis es draußen ist', () => {
		expect(read(mergeEntries(start('a', 'b', 'c'), ['a', 'c'], self))).toBe('a -b c');
		expect(read(mergeEntries(start('a', 'b', 'c'), ['c'], self))).toBe('-a -b c');
		expect(read(mergeEntries(start('a', 'b', 'c'), [], self))).toBe('-a -b -c');
	});

	it('kennzeichnet nur, was dazukommt', () => {
		expect(read(mergeEntries(start('a', 'b'), ['x', 'a', 'b', 'y'], self))).toBe('+x a b +y');
	});

	it('holt zurück, was noch auf dem Weg nach draußen ist', () => {
		const leaving = mergeEntries(start('a', 'b', 'c'), ['a', 'c'], self);
		expect(read(mergeEntries(leaving, ['a', 'b', 'c'], self))).toBe('a b c');
	});

	it('geht beim Umsortieren mit dem mit, was davor stand', () => {
		expect(read(mergeEntries(start('a', 'b', 'c'), ['c', 'a'], self))).toBe('c a -b');
	});

	it('nimmt den neuen Stand eines Eintrags', () => {
		const before = [{ key: 1, item: { id: 1, name: 'alt' }, open: true, isNew: false }];
		expect(mergeEntries(before, [{ id: 1, name: 'neu' }], (item) => item.id)[0].item.name).toBe('neu');
	});
});
