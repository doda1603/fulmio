/**
 * The backend on Render sleeps when nobody uses it and needs up to a minute to
 * wake. Pages that show something without waiting for it (the weather start)
 * would run their short timeouts (radar 8 s, station 6 s) against a sleeping
 * server and give up just before it answers.
 *
 * authService reports its first `/auth/me` here. That one is never answered from
 * a cache, so its answer means the server is awake. Until then `afterBackendWake`
 * holds a request back, its own timeout starts afterwards. Once the server has
 * answered, or when no first contact is running, requests start at once.
 */

let answered = false;
let contact: Promise<void> | null = null;

/** Reports a request that only the server itself can answer. */
export function trackBackendContact(request: Promise<unknown>): void {
	if (answered) return;
	const settled: Promise<void> = request
		.then(
			() => {
				answered = true;
			},
			// offline or timed out: waiting longer would not help
			() => {}
		)
		.then(() => {
			if (contact === settled) contact = null;
		});
	contact = settled;
}

/** Runs `start` at once, or as soon as the running first contact is through. */
export function afterBackendWake<T>(start: () => Promise<T>): Promise<T> {
	return contact ? contact.then(start) : start();
}

/** For tests */
export function resetBackendWake(): void {
	answered = false;
	contact = null;
}
