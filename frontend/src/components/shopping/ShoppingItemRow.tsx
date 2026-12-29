import { t } from '@lingui/core/macro';
import { useRef, useState, type MouseEvent, type PointerEvent, type RefCallback } from 'react';
import type { ShoppingListItem } from '$lib/shoppingListService';
import { Icon } from '../ui/Icon';

interface Props {
	item: ShoppingListItem;
	isPending: boolean;
	isCompleting: boolean;
	isHighlighted: boolean;
	sortable: boolean;
	/** Someone else put it on the list while the user is in the store. */
	isNew: boolean;
	/** Name of whoever added the item, shown in shared lists. */
	creatorName: string | null | undefined;
	onToggle: (item: ShoppingListItem) => void;
	onEdit: (item: ShoppingListItem) => void;
	onDelete: (item: ShoppingListItem) => void;
	/** Shows "Gab's nicht", only while shopping. */
	onMissing: ((item: ShoppingListItem) => void) | null;
	ref: RefCallback<HTMLElement>;
}

const SWIPE_THRESHOLD = 90;
/** Further than this in one direction decides between swiping and scrolling. */
const SWIPE_SLOP = 12;

/** Swipe a row by touch: to the right is "erledigt", to the left is "löschen". */
function useSwipe(onRight: () => void, onLeft: () => void) {
	const [x, setX] = useState(0);
	const [swiping, setSwiping] = useState(false);
	/** Where the finger is, kept apart from the state: a quick flick ends before React has drawn it. */
	const finger = useRef<{ id: number; x: number; y: number; dx: number; swiping: boolean } | null>(null);
	/** The browser sends a click after the swipe, it must not check the item off. */
	const swallowClick = useRef(false);

	function onPointerDown(event: PointerEvent<HTMLElement>) {
		if (event.pointerType === 'mouse') return;
		if ((event.target as HTMLElement).closest('[data-sort-handle], [data-no-swipe]')) return;
		finger.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, swiping: false };
	}

	function onPointerMove(event: PointerEvent<HTMLElement>) {
		const now = finger.current;
		if (event.pointerId !== now?.id) return;
		const dx = event.clientX - now.x;
		const dy = event.clientY - now.y;
		if (!now.swiping) {
			if (Math.abs(dy) > SWIPE_SLOP) finger.current = null;
			if (Math.abs(dy) > SWIPE_SLOP || Math.abs(dx) <= SWIPE_SLOP || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
			event.currentTarget.setPointerCapture(event.pointerId);
			setSwiping(true);
		}
		finger.current = { ...now, dx, swiping: true };
		setX(dx);
	}

	function onPointerEnd(event: PointerEvent<HTMLElement>) {
		const last = finger.current;
		if (event.pointerId !== last?.id) return;
		finger.current = null;
		if (!last.swiping) return;
		setSwiping(false);
		swallowClick.current = true;
		setTimeout(() => (swallowClick.current = false), 50);
		if (last.dx < -SWIPE_THRESHOLD) {
			setX(-window.innerWidth);
			onLeft();
		} else {
			setX(0);
			if (last.dx > SWIPE_THRESHOLD) onRight();
		}
	}

	function onClickCapture(event: MouseEvent) {
		if (!swallowClick.current) return;
		event.stopPropagation();
		event.preventDefault();
	}

	return { x, swiping, handlers: { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd, onClickCapture } };
}

function initialsOf(name: string): string {
	return name
		.split(/[\s._-]+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((part) => part[0].toUpperCase())
		.join('');
}

export function ShoppingItemRow({ item, isPending, isCompleting, isHighlighted, sortable, isNew, creatorName, onToggle, onEdit, onDelete, onMissing, ref }: Props) {
	const { x, swiping, handlers } = useSwipe(
		() => onToggle(item),
		() => onDelete(item)
	);
	const initials = initialsOf(creatorName ?? '');

	return (
		<li
			data-sort-item={item.id}
			className="sl-row group/row relative overflow-hidden data-[dragging=true]:z-10 data-[dragging=true]:overflow-visible data-[dragging=true]:shadow-xl"
			ref={ref}
		>
			{x !== 0 && (
				<div className={`absolute inset-0 flex items-center px-5 text-sm font-semibold ${x > 0 ? 'sl-swipe-done justify-start' : 'sl-swipe-delete justify-end'}`} aria-hidden="true">
					<span className={`flex items-center gap-2 ${Math.abs(x) < SWIPE_THRESHOLD ? 'opacity-50' : ''}`}>
						{x > 0 ? (
							<>
								<Icon name="check" className="h-5 w-5" />
								{t`Erledigt`}
							</>
						) : (
							<>
								{t`Löschen`}
								<Icon name="trash" className="h-5 w-5" />
							</>
						)}
					</span>
				</div>
			)}

			<div
				className={`sl-row-face relative flex min-h-14 items-center gap-0.5 pl-1.5 pr-1.5 ${isCompleting ? 'sl-row-done' : ''} ${isHighlighted ? 'sl-row-flash' : ''}`}
				style={{
					transform: x ? `translateX(${x}px)` : undefined,
					transition: swiping ? 'none' : 'transform 200ms ease, background-color 500ms',
					touchAction: 'pan-y'
				}}
				{...handlers}
			>
				{/* The whole row checks the item off, so it works in the store without any extra mode */}
				<button
					type="button"
					className="flex min-w-0 flex-1 items-center self-stretch rounded-xl text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--sl-focus)"
					onClick={() => onToggle(item)}
					aria-label={item.quantity ? t`„${item.name}“ (${item.quantity}) abhaken` : t`„${item.name}“ abhaken`}
					title={t`Abhaken`}
				>
					<span className="flex h-11 w-11 shrink-0 items-center justify-center">
						<span className={`sl-check ${isCompleting ? 'sl-check-on' : ''}`}>
							<Icon name="check" className="h-3.5 w-3.5" />
						</span>
					</span>
					<span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 py-2.5">
						<span className={`break-words text-[17px] font-medium leading-snug transition-colors sm:text-[15px] ${isCompleting ? 'text-(--sl-ink-4) line-through' : 'text-(--sl-ink)'}`}>
							{item.name}
						</span>
						{item.quantity && (
							<span className="sl-tag whitespace-nowrap rounded-md px-1.5 py-0.5 text-sm font-semibold tabular-nums text-(--sl-ink-2) sm:text-xs">{item.quantity}</span>
						)}
						{isNew ? (
							<span className="sl-volt rounded-md px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide">{t`neu`}</span>
						) : (
							item.unavailable_at && !isCompleting && <span className="text-xs text-(--sl-ink-3)">{t`letztes Mal nicht da`}</span>
						)}
						{isPending && (
							<span className="inline-flex items-center gap-1 text-[11px] font-medium text-(--sl-warn)" title={t`Noch nicht synchronisiert`}>
								<span className="h-1.5 w-1.5 rounded-full bg-(--sl-warn)" />
								{t`ausstehend`}
							</span>
						)}
					</span>
				</button>

				{initials && (
					<span
						className="sl-avatar mx-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold"
						title={t`Hinzugefügt von ${creatorName ?? ''}`}
						aria-label={t`Hinzugefügt von ${creatorName ?? ''}`}
					>
						{initials}
					</span>
				)}

				{onMissing && (
					<button
						type="button"
						data-no-swipe
						className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-(--sl-ink-3) transition hover:text-(--sl-ink) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
						onClick={() => onMissing(item)}
						title={t`Gab’s nicht`}
						aria-label={t`„${item.name}“ gab es nicht`}
					>
						<Icon name="prohibit" className="h-5 w-5" />
					</button>
				)}
				<button
					type="button"
					data-no-swipe
					className="flex h-11 w-10 shrink-0 items-center justify-center rounded-full text-(--sl-ink-4) transition hover:text-(--sl-ink) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
					onClick={() => onEdit(item)}
					title={t`Bearbeiten`}
					aria-label={t`„${item.name}“ bearbeiten`}
					aria-haspopup="dialog"
				>
					<Icon name="pencil-simple" className="h-[18px] w-[18px]" />
				</button>
				{sortable && (
					<button
						type="button"
						data-sort-handle
						className="flex h-11 w-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-full text-(--sl-ink-4) transition hover:text-(--sl-ink) focus-visible:outline-2 focus-visible:outline-(--sl-focus) active:cursor-grabbing"
						aria-label={t`„${item.name}“ verschieben (Pfeiltasten)`}
						title={t`Ziehen zum Sortieren`}
					>
						<Icon name="dots-six-vertical" className="h-5 w-5" />
					</button>
				)}
			</div>
		</li>
	);
}
