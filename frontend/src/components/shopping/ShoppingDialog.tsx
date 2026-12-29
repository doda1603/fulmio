import { t } from '@lingui/core/macro';
import { Fragment, use, type ReactNode } from 'react';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { SheetContext, useSheet } from '$lib/react/useSheet';
import { Icon } from '../ui/Icon';

interface Props {
	open: boolean;
	size?: 'md' | 'lg';
	onClose: () => void;
	/** A `DialogContent`. Built anew each time the dialog opens, so a form in it starts with its own values. */
	children: ReactNode;
}

/**
 * Bottom sheet on phones, centered dialog from sm upwards. The frame ends above the
 * keyboard (--kb from keyboardInset on .sl-root) and the panel is never taller than what
 * is visible, so the buttons in the footer stay in reach while typing.
 */
export function ShoppingDialog({ open, size = 'md', onClose, children }: Props) {
	const duration = useReducedMotion() ? 0 : 200;
	const { mounted, opening, titleId, backdrop, panel } = useSheet(open, onClose, duration);
	if (!mounted) return null;

	return (
		<div className="sl-sheet-frame fixed inset-0 z-[60] flex items-end justify-center sm:items-center">
			<button type="button" className="absolute inset-0 cursor-default bg-black/55 backdrop-blur-sm" aria-label={t`Schließen`} tabIndex={-1} onClick={onClose} ref={backdrop} />
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				className={`sl-sheet relative flex w-full flex-col overflow-hidden rounded-t-[1.75rem] sm:mx-4 sm:rounded-[1.75rem] ${size === 'lg' ? 'sm:max-w-xl' : 'sm:max-w-md'}`}
				ref={panel}
			>
				<div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-(--sl-line-2) sm:hidden" aria-hidden="true" />
				<StillWhenClosed open={open}>
					<SheetContext value={{ titleId, onClose }}>
						<Fragment key={opening}>{children}</Fragment>
					</SheetContext>
				</StillWhenClosed>
			</div>
		</div>
	);
}

interface ContentProps {
	title: string;
	description?: string;
	/** Buttons at the lower edge, always in reach. */
	footer?: ReactNode;
	children?: ReactNode;
}

export function DialogContent({ title, description, footer, children }: ContentProps) {
	const { titleId, onClose } = use(SheetContext)!;
	return (
		<>
			<div className="flex shrink-0 items-start gap-3 px-5 pb-2 pt-4">
				<div className="min-w-0 flex-1">
					<h2 id={titleId} className="m-0 text-lg font-semibold text-(--sl-ink)">
						{title}
					</h2>
					{description && <p className="m-0 mt-0.5 text-sm text-(--sl-ink-3)">{description}</p>}
				</div>
				<button
					type="button"
					className="-mb-1 -mr-3 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-(--sl-ink-3) transition hover:text-(--sl-ink) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
					onClick={onClose}
					aria-label={t`Schließen`}
				>
					<Icon name="x" className="h-5 w-5" />
				</button>
			</div>
			{children && <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>}
			{footer && <div className="flex shrink-0 items-center justify-end gap-2 border-t border-(--sl-line) px-5 py-3">{footer}</div>}
		</>
	);
}
