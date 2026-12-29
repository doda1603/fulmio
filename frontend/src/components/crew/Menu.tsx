import { t } from '@lingui/core/macro';
import { createContext, use, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { fade, pop, usePresence } from '$lib/react/transitions';
import { useBackClose } from '$lib/react/useBackClose';
import { placeMenu } from '$lib/ui/placeMenu';
import { SheetBody, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import type { IconName } from '$lib/icons/glyphs';

/** Where a menu opens. `byKey`: the first entry takes the focus. */
export interface MenuPoint {
	x: number;
	y: number;
	byKey?: boolean;
}

/** For a click that opens actions: at the mouse, or below the button when it came from the keyboard. Nothing for a finger, there a sheet comes. */
export function menuAt(event: MouseEvent): MenuPoint | undefined {
	if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return undefined;
	if (event.clientX || event.clientY) return { x: event.clientX, y: event.clientY };
	const box = event.currentTarget.getBoundingClientRect();
	return { x: box.left, y: box.bottom + 4, byKey: true };
}

/** Whether the actions stand in a menu at the mouse or in a sheet */
const InMenu = createContext(false);

/** With a mouse: the actions right where it was clicked. */
export function CrewMenu({ open, at, onClose, children }: { open: boolean; at: MenuPoint | null; onClose: () => void; children: ReactNode }) {
	const still = useReducedMotion();
	const [mounted, panel] = usePresence(open, still ? fade(80) : pop(130));
	const box = useRef<HTMLDivElement>(null);
	useBackClose(open, onClose);

	useLayoutEffect(() => {
		const node = box.current;
		if (!open || !mounted || !node || !at) return;
		const { left, top, origin } = placeMenu(at, node.offsetWidth, node.offsetHeight, { width: innerWidth, height: innerHeight });
		node.style.left = `${left}px`;
		node.style.top = `${top}px`;
		node.style.transformOrigin = origin;
	}, [open, mounted, at]);

	useEffect(() => {
		const node = box.current;
		if (!open || !node) return;
		const before = document.activeElement;
		const first = at?.byKey ? node.querySelector<HTMLElement>('[role="menuitem"]:not([hidden], :disabled)') : null;
		(first ?? node).focus({ preventScroll: true });
		return () => {
			const now = document.activeElement;
			if ((now === document.body || node.contains(now)) && before instanceof HTMLElement) before.focus({ preventScroll: true });
		};
	}, [open, at]);

	function onKeyDown(event: KeyboardEvent) {
		if (event.key === 'Escape' || event.key === 'Tab') {
			event.preventDefault();
			event.nativeEvent.stopImmediatePropagation();
			return onClose();
		}
		const items = [...box.current!.querySelectorAll<HTMLElement>('[role="menuitem"]:not([hidden], :disabled)')].filter((item) => item.getClientRects().length > 0);
		const now = items.indexOf(document.activeElement as HTMLElement);
		const next = { ArrowDown: now + 1, ArrowUp: now < 0 ? items.length - 1 : now - 1, Home: 0, End: items.length - 1 }[event.key];
		if (next === undefined) return;
		event.preventDefault();
		items[(next + items.length) % items.length]?.focus();
	}

	if (!mounted) return null;
	return (
		<div className="cw-look">
			<button
				type="button"
				className="cw-menu-behind"
				aria-label={t`Menü schließen`}
				tabIndex={-1}
				inert={!open}
				onPointerDown={onClose}
				onWheel={onClose}
				onContextMenu={(event) => event.preventDefault()}
			/>
			<div className="cw-menu-place" ref={box} role="menu" aria-label={t`Aktionen`} tabIndex={-1} onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
				<div className="cw-menu" ref={panel}>
					<StillWhenClosed open={open}>
						<InMenu value={true}>{children}</InMenu>
					</StillWhenClosed>
				</div>
			</div>
		</div>
	);
}

/** Actions for something: a sheet with a title for the finger, only the entries in a menu. */
export function Actions({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
	if (use(InMenu)) return children;
	return (
		<>
			<SheetHeader title={title} description={description} />
			<SheetBody>{children}</SheetBody>
		</>
	);
}

/** One entry of `Actions` */
export function Act({ icon, danger, disabled, onClick, children }: { icon: IconName; danger?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
	const inMenu = use(InMenu);
	return (
		<button type="button" role={inMenu ? 'menuitem' : undefined} className="cw-act" data-danger={danger || undefined} disabled={disabled} onClick={onClick}>
			<Icon name={icon} />
			<span className="min-w-0 flex-1 truncate text-left">{children}</span>
		</button>
	);
}

export const ActLine = () => <hr className="cw-act-line" />;

/** Keeps the last value while something closes, it still has to stand where it was. */
export function useLast<T>(value: T | null): T | null {
	const [last, setLast] = useState(value);
	if (value !== null && value !== last) setLast(value);
	return value ?? last;
}
