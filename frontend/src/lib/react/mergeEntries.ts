export type EntryKey = string | number;

export interface ListEntry<T> {
	key: EntryKey;
	item: T;
	/** False while it plays its way out. */
	open: boolean;
	/** Came to a list that was already there, so it plays its way in. */
	isNew: boolean;
}

/** The entries for new items, with those that are gone still in place, right behind what stood before them. */
export function mergeEntries<T>(before: ListEntry<T>[], items: T[], keyOf: (item: T) => EntryKey): ListEntry<T>[] {
	const known = new Map(before.map((entry) => [entry.key, entry]));
	const next = items.map((item): ListEntry<T> => {
		const key = keyOf(item);
		return { key, item, open: true, isNew: known.get(key)?.isNew ?? true };
	});
	const present = new Set(next.map((entry) => entry.key));
	before.forEach((entry, index) => {
		if (present.has(entry.key)) return;
		const after = index === 0 ? -1 : next.findIndex(({ key }) => key === before[index - 1].key);
		next.splice(after + 1, 0, { ...entry, open: false });
	});
	return next;
}
