import { createContext, useEffect, useEffectEvent, useId, useState, type RefCallback } from 'react';
import { inApp } from '../native/shell';
import { fade, fly, usePresence, type Transition } from './transitions';
import { useBackClose } from './useBackClose';

/** For the head of a sheet: the id that names it, and how to close it. */
export const SheetContext = createContext<{ titleId: string; onClose: () => void } | null>(null);

interface Sheet {
	/** False once it has played its way out. */
	mounted: boolean;
	/** Goes up with every opening, as key for the contents: they are built anew each time. */
	opening: number;
	titleId: string;
	backdrop: RefCallback<HTMLElement>;
	panel: RefCallback<HTMLElement>;
}

/** What every sheet does, whatever it looks like: comes and goes, closes on Escape, holds the page behind. */
export function useSheet(open: boolean, onClose: () => void, duration = 200, comes: Transition = fly({ y: 40, duration })): Sheet {
	const [mounted, backdrop, panel] = usePresence(open, fade(duration * 0.75), comes);
	const titleId = useId();

	// Opened again while still on its way out, it is a new sheet all the same.
	const [seen, setSeen] = useState({ open, openings: 0 });
	if (seen.open !== open) setSeen({ open, openings: seen.openings + (open ? 1 : 0) });

	// In the app everything on top closes this way, in the browser only what asks for it
	useBackClose(inApp && open, onClose);

	const onKeydown = useEffectEvent((event: KeyboardEvent) => {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		onClose();
	});

	useEffect(() => {
		if (!open) return;
		window.addEventListener('keydown', onKeydown);
		// Keep the page behind from scrolling while the sheet is open.
		const previous = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			window.removeEventListener('keydown', onKeydown);
			document.body.style.overflow = previous;
		};
	}, [open]);

	return { mounted, opening: seen.openings, titleId, backdrop, panel };
}
