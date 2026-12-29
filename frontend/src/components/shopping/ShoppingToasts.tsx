import { t } from '@lingui/core/macro';
import type { Undo } from '$lib/shoppingView';
import { Entries } from '$lib/react/Entries';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { fly } from '$lib/react/transitions';
import { useStore } from '$lib/react/useStore';
import { toast, type ToastType } from '$lib/ui/toast';

interface Props {
	undo: Undo | null;
	/** While a sheet is open they move to the top, where they cover none of its buttons. */
	atTop: boolean;
	onUndo: () => void;
}

const TONE: Record<ToastType, string> = { success: 'sl-toast-ok', error: 'sl-toast-error', info: '' };

/** Messages and undo float above the add bar, so above the keyboard too. */
export function ShoppingToasts({ undo, atTop, onUndo }: Props) {
	const toasts = useStore(toast);
	const flyIn = fly({ y: 16, duration: useReducedMotion() ? 0 : 180 });

	return (
		<div className={`sl-toasts pointer-events-none fixed inset-x-0 z-[70] flex flex-col items-center gap-2 px-4 ${atTop ? 'sl-toasts-top' : ''}`}>
			<Entries items={toasts} keyOf={(entry) => entry.id} transition={flyIn}>
				{(entry, ref) => (
					<div className={`sl-toast pointer-events-auto w-full max-w-sm rounded-2xl px-4 py-3 text-sm ${TONE[entry.type]}`} role="status" aria-live="polite" ref={ref}>
						{entry.message}
					</div>
				)}
			</Entries>
			{undo && (
				<Entries items={[undo]} keyOf={(entry) => entry.id} transition={flyIn}>
					{(entry, ref) => (
						<div className="sl-toast pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-2xl py-1.5 pl-4 pr-1.5 text-sm" role="status" aria-live="polite" ref={ref}>
							<span className="min-w-0 flex-1 truncate">{entry.message}</span>
							<button type="button" className="sl-toast-action inline-flex h-10 shrink-0 items-center rounded-full px-3.5 font-semibold" onClick={onUndo}>
								{t`Rückgängig`}
							</button>
						</div>
					)}
				</Entries>
			)}
		</div>
	);
}
