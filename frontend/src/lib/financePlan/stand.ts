/**
 * A small state outside the components: read via `stand.state`, change via
 * `stand.update({ … })`. Components read with `useStand` and only render when something has changed.
 */
export class Stand<T extends object> {
	state: Readonly<T>;
	private readonly listeners = new Set<() => void>();
	private readonly leer: () => T;

	constructor(leer: () => T) {
		this.leer = leer;
		this.state = leer();
	}

	update(change: Partial<T>): void {
		const next = { ...this.state, ...change };
		if ((Object.keys(change) as (keyof T)[]).every((key) => Object.is(this.state[key], next[key]))) return;
		this.state = next;
		for (const listener of [...this.listeners]) listener();
	}

	/** Everything as at the start */
	reset(): void {
		this.update(this.leer());
	}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	};

	get = (): Readonly<T> => this.state;
}
