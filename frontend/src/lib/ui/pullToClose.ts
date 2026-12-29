/** Pulling a sheet down with the finger closes it, as its handle promises. */

/** From here on it is meant, below it is still a tap */
const CLAIM_PX = 6;
/** A pull over this part of its height closes it, however slow */
const FAR = 0.32;
/** px per ms. A flick closes it from anywhere, one upwards keeps it. */
const FLICK = 0.4;
/** The speed of letting go counts, not that of the whole way */
const RECENT_MS = 100;
const BACK_MS = 280;

export interface Sample {
	y: number;
	at: number;
}

/** Speed at the end of the gesture in px per ms, down is positive. 0 for a finger that has come to rest. */
export function speedOf(samples: readonly Sample[], now: number): number {
	const recent = samples.filter((s) => now - s.at <= RECENT_MS);
	if (recent.length < 2) return 0;
	const time = recent.at(-1)!.at - recent[0].at;
	return time > 0 ? (recent.at(-1)!.y - recent[0].y) / time : 0;
}

export function closesSheet(pulled: number, height: number, speed: number): boolean {
	if (speed <= -FLICK) return false;
	return speed >= FLICK ? pulled > CLAIM_PX : pulled > height * FAR;
}

/** Fields need the gesture themselves, for the cursor or their value. */
const KEEPS = 'input:not([type="checkbox"], [type="radio"]), textarea, select, video, [data-no-pull]';

/** Whether something between the finger and the sheet can still scroll up. That goes first. */
function scrollsUp(target: Element, panel: HTMLElement): boolean {
	for (let node: Element | null = target; node && node !== panel; node = node.parentElement) if (node.scrollTop > 0) return true;
	return false;
}

/**
 * For a sheet at the lower edge. `backdrop` gets lighter on the way. On letting go it either glides back
 * or `onClose` is called, the sheet then leaves from where it is. Returns the cleanup.
 */
export function pullToClose(panel: HTMLElement, backdrop: HTMLElement, onClose: () => void): () => void {
	let start: { x: number; y: number } | null = null;
	/** Where the finger was when the sheet came loose */
	let from: number | null = null;
	let samples: Sample[] = [];

	function place(pulled: number) {
		panel.style.transform = pulled ? `translateY(${pulled}px)` : '';
		backdrop.style.opacity = pulled ? String(Math.max(0, 1 - pulled / panel.offsetHeight)) : '';
	}

	function onStart(event: TouchEvent) {
		const target = event.target as Element;
		start = null;
		from = null;
		// Centered on larger screens, there is no edge to pull it to
		if (event.touches.length !== 1 || !matchMedia('(width < 40rem)').matches || target.closest(KEEPS) || scrollsUp(target, panel)) return;
		const { clientX: x, clientY: y } = event.touches[0];
		start = { x, y };
		samples = [{ y, at: event.timeStamp }];
	}

	function onMove(event: TouchEvent) {
		if (!start) return;
		const { clientX: x, clientY: y } = event.touches[0];
		const down = y - start.y;
		if (from === null) {
			// Sideways or up it belongs to the contents
			if (Math.abs(x - start.x) > Math.max(CLAIM_PX, Math.abs(down)) || down < -CLAIM_PX || !event.cancelable) {
				start = null;
				return;
			}
			if (down <= 0) return;
			event.preventDefault();
			if (down < CLAIM_PX) return;
			from = y;
			if (document.activeElement instanceof HTMLElement && panel.contains(document.activeElement)) document.activeElement.blur();
		}
		if (event.cancelable) event.preventDefault();
		samples = [...samples.slice(-8), { y, at: event.timeStamp }];
		place(Math.max(0, y - from));
	}

	function onEnd(event: TouchEvent) {
		if (!start || from === null) return;
		const pulled = Math.max(0, samples.at(-1)!.y - from);
		start = null;
		from = null;
		if (event.type === 'touchend' && closesSheet(pulled, panel.offsetHeight, speedOf(samples, event.timeStamp))) return onClose();
		const back = { duration: BACK_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
		const lighter = backdrop.style.opacity || '1';
		place(0);
		panel.animate([{ transform: `translateY(${pulled}px)` }, { transform: 'none' }], back);
		backdrop.animate([{ opacity: lighter }, { opacity: '1' }], back);
	}

	panel.addEventListener('touchstart', onStart, { passive: true });
	// Not passive: once the sheet follows the finger nothing else may scroll
	panel.addEventListener('touchmove', onMove, { passive: false });
	panel.addEventListener('touchend', onEnd);
	panel.addEventListener('touchcancel', onEnd);
	return () => {
		place(0);
		panel.removeEventListener('touchstart', onStart);
		panel.removeEventListener('touchmove', onMove);
		panel.removeEventListener('touchend', onEnd);
		panel.removeEventListener('touchcancel', onEnd);
	};
}
