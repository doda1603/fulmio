/**
 * Keeps the screen on for a while (Wake Lock), for lists that are read with full hands.
 * Best effort: not every browser has it, and the battery saver can refuse it.
 */
export interface ScreenKeeper {
	/** Screen stays on from now until `idleMs` have passed without another call. */
	keep: () => void;
	/** The browser drops the lock in the background, this takes it back if it is still wanted. */
	resume: () => void;
	release: () => void;
}

export function createScreenKeeper(idleMs: number): ScreenKeeper {
	let lock: WakeLockSentinel | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;

	async function acquire() {
		if (!('wakeLock' in navigator) || lock) return;
		try {
			const granted = await navigator.wakeLock.request('screen');
			// Let go again while the request was on its way
			if (!timer) return void granted.release();
			lock = granted;
			granted.addEventListener('release', () => (lock = null));
		} catch {
			// Not allowed, for example in battery saver
		}
	}

	function release() {
		if (timer) clearTimeout(timer);
		timer = null;
		lock?.release().catch(() => {});
		lock = null;
	}

	return {
		keep() {
			if (timer) clearTimeout(timer);
			timer = setTimeout(release, idleMs);
			void acquire();
		},
		resume() {
			if (timer) void acquire();
		},
		release
	};
}
