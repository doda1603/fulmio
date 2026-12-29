import { t } from '@lingui/core/macro';
import { Fragment, use, useEffect, useEffectEvent, useRef, type ReactNode } from 'react';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { fade, pop, rise, type Transition } from '$lib/react/transitions';
import { useBackClose } from '$lib/react/useBackClose';
import { SheetContext, useSheet } from '$lib/react/useSheet';
import { keepFieldVisible, keyboardInset } from '$lib/ui/keyboardInset';
import { pullToClose } from '$lib/ui/pullToClose';
import styles from './BottomSheet.module.css';

interface Props {
	open: boolean;
	size?: 'md' | 'lg';
	/** Extra classes for the panel, for modules with their own look */
	panelClass?: string;
	/** Comes in from the edge of the screen, follows the finger and closes when it is pulled down */
	pull?: boolean;
	onClose: () => void;
	/** SheetHeader, SheetBody, SheetFooter. Built anew each time the sheet opens, so a form in it starts empty. */
	children: ReactNode;
}

/** From the lower edge on phones, in the middle otherwise */
const fromEdge: Transition = (node) => (matchMedia('(width < 40rem)').matches ? rise(260) : pop(160))(node);

/**
 * Bottom sheet on phones, centered dialog from sm upwards. Phones lay the keyboard over
 * the page without resizing it, so the frame ends above the keyboard (--kb from
 * keyboardInset) and the panel is never taller than what is still visible: the buttons in
 * the footer stay in reach while typing.
 */
export function BottomSheet({ open, size = 'md', panelClass = '', pull = false, onClose, children }: Props) {
	const still = useReducedMotion();
	const { mounted, opening, titleId, backdrop, panel } = useSheet(open, onClose, pull ? 260 : undefined, pull ? (still ? fade(120) : fromEdge) : undefined);
	const handle = useRef<HTMLDivElement>(null);
	useBackClose(pull && open, onClose);

	const close = useEffectEvent(onClose);
	useEffect(() => {
		if (!pull || !open || !mounted) return;
		const node = handle.current!.parentElement!;
		return pullToClose(node, node.previousElementSibling as HTMLElement, () => close());
	}, [pull, open, mounted]);
	if (!mounted) return null;

	return (
		<div className={`${styles['sheet-frame']} fixed inset-0 z-[60] flex items-end justify-center sm:items-center`} ref={keyboardInset}>
			<button type="button" className={`absolute inset-0 cursor-default ${pull ? 'bg-black/60' : 'bg-black/50 backdrop-blur-sm'}`} aria-label={t`Schließen`} tabIndex={-1} onClick={onClose} ref={backdrop} />
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				className={`${styles['sheet-panel']} relative flex w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl dark:bg-gray-900 sm:mx-4 sm:rounded-3xl ${size === 'lg' ? 'sm:max-w-xl' : 'sm:max-w-md'} ${panelClass}`}
				ref={panel}
			>
				<div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-gray-300 dark:bg-gray-700 sm:hidden" aria-hidden="true" ref={handle} />
				<StillWhenClosed open={open}>
					<SheetContext value={{ titleId, onClose }}>
						<Fragment key={opening}>{children}</Fragment>
					</SheetContext>
				</StillWhenClosed>
			</div>
		</div>
	);
}

export function SheetHeader({ title, description }: { title: string; description?: string }) {
	const { titleId, onClose } = use(SheetContext)!;
	return (
		<div className={`${styles['sheet-edge']} flex shrink-0 items-start gap-3 px-5 pb-2 pt-4`}>
			<div className="min-w-0 flex-1">
				<h2 id={titleId} className="text-lg font-semibold text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100">
					{title}
				</h2>
				{description && <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{description}</p>}
			</div>
			<button
				type="button"
				className="-mb-1 -mr-3 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-300"
				onClick={onClose}
				aria-label={t`Schließen`}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
					<path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
				</svg>
			</button>
		</div>
	);
}

/** The only part that scrolls. */
export function SheetBody({ children }: { children: ReactNode }) {
	return (
		<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4" ref={keepFieldVisible}>
			{children}
		</div>
	);
}

export function SheetFooter({ children }: { children: ReactNode }) {
	return <div className={`${styles['sheet-edge']} flex shrink-0 items-center justify-end gap-2 border-t border-gray-100 px-5 py-3 dark:border-gray-800`}>{children}</div>;
}
