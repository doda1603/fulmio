// Values that live outside the components: who is signed in, the theme, what waits to be
// sent. Plain TypeScript, so services and tests use them without React. Components read
// them with `useStore` (lib/react/useStore.ts).

export type Subscriber<T> = (value: T) => void;

export interface Readable<T> {
	/** Calls `run` at once with the current value and again with every change. Returns how to stop. */
	subscribe(run: Subscriber<T>): () => void;
}

export interface Writable<T> extends Readable<T> {
	set(value: T): void;
	update(change: (value: T) => T): void;
}

/** Runs while anybody listens, for stores that watch something. Returns how to stop watching. */
export type Start<T> = (set: (value: T) => void) => void | (() => void);

/** An object counts as changed even if it is the same one, it may have been changed inside. */
function changed(before: unknown, after: unknown): boolean {
	return !Object.is(before, after) || (typeof after === 'object' && after !== null) || typeof after === 'function';
}

// A subscriber may set a store itself. Everybody first hears of the value that is being
// told right now, only then of the next one.
const pending: (() => void)[] = [];

export function writable<T>(value: T, start?: Start<T>): Writable<T> {
	const subscribers = new Set<{ run: Subscriber<T> }>();
	let stop: void | (() => void);

	function set(next: T) {
		if (!changed(value, next)) return;
		value = next;
		const busy = pending.length > 0;
		for (const subscriber of subscribers) pending.push(() => subscriber.run(next));
		if (busy) return;
		for (let i = 0; i < pending.length; i++) pending[i]();
		pending.length = 0;
	}

	return {
		set,
		update: (change) => set(change(value)),
		subscribe(run) {
			const subscriber = { run };
			subscribers.add(subscriber);
			if (subscribers.size === 1) stop = start?.(set);
			run(value);
			return () => {
				if (!subscribers.delete(subscriber) || subscribers.size > 0) return;
				stop?.();
				stop = undefined;
			};
		}
	};
}

export function readable<T>(value: T, start?: Start<T>): Readable<T> {
	return { subscribe: writable(value, start).subscribe };
}

/** The value right now. */
export function get<T>(store: Readable<T>): T {
	let current!: T;
	store.subscribe((value) => (current = value))();
	return current;
}
