import { useState, type ReactNode, type RefCallback } from 'react';
import { mergeEntries, type EntryKey, type ListEntry } from './mergeEntries';
import { StillWhenClosed } from './StillWhenClosed';
import { useEntryMotion, type Transition } from './transitions';

interface EntryProps<T> {
	transition: Transition;
	/** Draws one entry, `ref` belongs to its outermost element. */
	children: (item: T, ref: RefCallback<HTMLElement>) => ReactNode;
}

interface Props<T> extends EntryProps<T> {
	items: T[];
	keyOf: (item: T) => EntryKey;
}

/**
 * `{#each}` with a `transition:` on every entry: what comes to the list plays its way in,
 * what goes stays until it has played its way out. What is there when the list appears
 * just stands there, and when the whole list goes, it goes at once.
 */
export function Entries<T>({ items, keyOf, transition, children }: Props<T>) {
	const [list, setList] = useState(() => ({
		items,
		entries: items.map((item): ListEntry<T> => ({ key: keyOf(item), item, open: true, isNew: false }))
	}));
	if (list.items !== items) setList({ items, entries: mergeEntries(list.entries, items, keyOf) });

	const forget = (key: EntryKey) => setList((now) => ({ ...now, entries: now.entries.filter((entry) => entry.open || entry.key !== key) }));

	return list.entries.map((entry) => (
		<Entry key={entry.key} entry={entry} transition={transition} onGone={() => forget(entry.key)}>
			{children}
		</Entry>
	));
}

function Entry<T>({ entry, transition, onGone, children }: EntryProps<T> & { entry: ListEntry<T>; onGone: () => void }) {
	const ref = useEntryMotion(entry.open, entry.isNew, transition, onGone);
	return <StillWhenClosed open={entry.open}>{children(entry.item, ref)}</StillWhenClosed>;
}
