import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { gridSpanStyles, type WidgetId } from '$lib/dashboardLayout';
import type { DashboardData } from '$lib/dashboardService';
import { Icon } from '../ui/Icon';
import type { CardProps } from './cards';
import css from './WidgetGrid.module.css';

interface Props {
	widgets: WidgetId[];
	editing: boolean;
	data: DashboardData | null;
	/** Put `id` into the slot of `target` while dragging */
	onMove: (id: WidgetId, target: WidgetId) => void;
	/** Move `id` one step with the arrow keys */
	onStep: (id: WidgetId, step: 1 | -1) => void;
	/** Dragging has changed the order and it can be saved */
	onCommit: () => void;
	ref: RefObject<HTMLDivElement | null>;
}

type LoadCard = () => Promise<ComponentType<CardProps>>;

// Each preview is its own chunk and only loads when it scrolls into view
const CARDS: Record<Exclude<WidgetId, 'weather'>, { title: string; load: LoadCard }> = {
	shopping: { title: t`Einkaufsliste`, load: async () => (await import('./ShoppingPreview')).ShoppingPreview },
	courses: { title: t`Cryptokurse`, load: async () => (await import('./CoursesPreview')).CoursesPreview },
	consumption: { title: t`Verbrauch`, load: async () => (await import('./ConsumptionPreview')).ConsumptionPreview },
	crew: { title: 'Crew', load: async () => (await import('./CrewPreview')).CrewPreview },
	finance_plan: { title: t`Finanzplan`, load: async () => (await import('./FinancePlanPreview')).FinancePlanPreview },
	forex: { title: t`Währungsrechner`, load: async () => (await import('./ForexPreview')).ForexPreview }
};

const STEPS: Record<string, 1 | -1> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function WidgetGrid({ widgets, editing, data, onMove, onStep, onCommit, ref }: Props) {
	/** The card whose place is read out. */
	const [moved, setMoved] = useState<WidgetId | null>(null);
	const { dragging, startDrag } = useCardDrag(onMove, onCommit);
	const spans = gridSpanStyles(widgets);

	// Mouse drags the card, touch the handle (the card still scrolls)
	function handlePointerDown(event: PointerEvent, id: WidgetId) {
		if (!editing || event.button !== 0) return;
		if (event.pointerType !== 'mouse' && !(event.target as Element).closest('[data-drag-handle]')) return;
		event.preventDefault();
		setMoved(id);
		startDrag(id, event);
	}

	function handleKeyDown(event: KeyboardEvent, id: WidgetId) {
		const step = STEPS[event.key];
		if (!step) return;
		event.preventDefault();
		setMoved(id);
		onStep(id, step);
	}

	return (
		<>
			<div className={css.grid} role={editing ? 'list' : undefined} ref={ref}>
				{widgets.map((id, i) => {
					const card = id === 'weather' ? null : CARDS[id];
					return (
						<div
							key={id}
							className={`${css.cell} ${editing ? css.cellEditing : ''} ${dragging === id ? css.cellDragging : ''}`}
							style={{ ...spans.get(id), '--i': i } as CSSProperties}
							role={editing ? 'listitem' : undefined}
							data-widget-id={id}
							onPointerDown={(event) => handlePointerDown(event, id)}
						>
							<div className={`${css.cellInner} h-full`} inert={editing}>
								{card && <LazyCard load={card.load} data={data} />}
							</div>
							{editing && card && (
								<button
									type="button"
									data-drag-handle
									className={`${css.handle} absolute right-2 top-2 z-10 flex h-10 w-10 cursor-grab items-center justify-center active:cursor-grabbing`}
									aria-label={t`${card.title} verschieben. Mit den Pfeiltasten bewegen.`}
									onKeyDown={(event) => handleKeyDown(event, id)}
								>
									<Icon name="dots-six-vertical" className="h-5 w-5" />
								</button>
							)}
						</div>
					);
				})}
			</div>
			<p className="sr-only" aria-live="polite">
				{moved && moved !== 'weather' ? t`${CARDS[moved].title}: Position ${widgets.indexOf(moved) + 1} von ${widgets.length}` : ''}
			</p>
		</>
	);
}

/**
 * Fetches a card once it scrolls into view. By hand and not with `lazy` and <Suspense>:
 * React holds back what follows a fallback for up to 300 ms, and the start page would
 * show its placeholders that much longer.
 */
function LazyCard({ load, data }: { load: LoadCard } & CardProps) {
	const [Card, setCard] = useState<ComponentType<CardProps> | null>(null);
	const box = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const observer = new IntersectionObserver(
			(entries) => {
				if (!entries.some((entry) => entry.isIntersecting)) return;
				observer.disconnect();
				void load().then((loaded) => setCard(() => loaded));
			},
			{ threshold: 0.1, rootMargin: '100px' }
		);
		observer.observe(box.current!);
		return () => observer.disconnect();
	}, [load]);

	return (
		<div ref={box} className="h-full min-h-[10.5rem]">
			{Card ? (
				<Card data={data} />
			) : (
				<div className={`${css.placeholder} h-full min-h-[10.5rem] animate-pulse`} />
			)}
		</div>
	);
}

// ---------- Ziehen ----------

/** Two cards do not swap again faster than this, the last one is still on its way. */
const SWAP_PAUSE_MS = 260;
const EDGE_PX = 90;
const PHONE_NAV_PX = 150;
const SCROLL_STEP = 9;

/** The other card under the pointer. Only its middle counts, otherwise it flips back at the edge. */
function cardAt(x: number, y: number, dragged: WidgetId): WidgetId | null {
	const cell = document
		.elementsFromPoint(x, y)
		.map((element) => element.closest<HTMLElement>('[data-widget-id]'))
		.find((element) => element && element.dataset.widgetId !== dragged);
	if (!cell) return null;
	const box = cell.getBoundingClientRect();
	const nearX = Math.abs(x - (box.left + box.width / 2)) < box.width * 0.4;
	const nearY = Math.abs(y - (box.top + box.height / 2)) < box.height * 0.4;
	return nearX && nearY ? (cell.dataset.widgetId as WidgetId) : null;
}

function useCardDrag(onMove: Props['onMove'], onCommit: Props['onCommit']) {
	const [dragging, setDragging] = useState<WidgetId | null>(null);
	const pointer = useRef({ x: 0, y: 0 });
	const move = useEffectEvent(onMove);
	const commit = useEffectEvent(onCommit);

	useEffect(() => {
		if (!dragging) return;
		let swappedAt = 0;
		let hasMoved = false;
		let frame = requestAnimationFrame(autoScroll);

		function swap() {
			if (performance.now() - swappedAt < SWAP_PAUSE_MS) return;
			const target = cardAt(pointer.current.x, pointer.current.y, dragging!);
			if (!target) return;
			swappedAt = performance.now();
			hasMoved = true;
			move(dragging!, target);
		}

		function follow(event: globalThis.PointerEvent) {
			pointer.current = { x: event.clientX, y: event.clientY };
			swap();
		}

		function autoScroll() {
			const { y } = pointer.current;
			const bottom = window.innerHeight - (window.innerWidth < 768 ? PHONE_NAV_PX : EDGE_PX);
			if (y < EDGE_PX) window.scrollBy(0, -SCROLL_STEP);
			else if (y > bottom) window.scrollBy(0, SCROLL_STEP);
			swap();
			frame = requestAnimationFrame(autoScroll);
		}

		const stop = () => setDragging(null);
		window.addEventListener('pointermove', follow);
		window.addEventListener('pointerup', stop);
		window.addEventListener('pointercancel', stop);
		return () => {
			window.removeEventListener('pointermove', follow);
			window.removeEventListener('pointerup', stop);
			window.removeEventListener('pointercancel', stop);
			cancelAnimationFrame(frame);
			if (hasMoved) commit();
		};
	}, [dragging]);

	function startDrag(id: WidgetId, event: PointerEvent) {
		pointer.current = { x: event.clientX, y: event.clientY };
		setDragging(id);
	}

	return { dragging, startDrag };
}
