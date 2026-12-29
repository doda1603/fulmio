import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react';
import type { ShoppingListItem } from '$lib/shoppingListService';
import type { ShoppingSession } from '$lib/shoppingSession';
import type { ItemGroup, ShoppingView } from '$lib/shoppingView';
import { Entries } from '$lib/react/Entries';
import { slide } from '$lib/react/transitions';
import { moveItem, pointerSortable } from '$lib/ui/pointerSortable';
import { Icon } from '../ui/Icon';
import { ShoppingItemRow } from './ShoppingItemRow';
import { btnPrimary, card, chip, kicker, seg, segOption } from './ui';

export type ViewMode = 'aisles' | 'custom';

interface Props {
	session: ShoppingSession;
	view: ShoppingView;
	userId: string;
	groups: ItemGroup[];
	mode: ViewMode;
	/** The aisles stand in the order learned from the own trips. */
	learnedOrder: boolean;
	pendingIds: ReadonlySet<string>;
	onMode: (mode: ViewMode) => void;
	onOpenAisles: () => void;
	onOpenStats: () => void;
	onOpenTemplates: () => void;
}

const slideRow = slide(180);
const hint = 'm-0 mt-3 px-1 text-xs text-(--sl-ink-3)';

/** What is still to buy, by aisle or in the own order. */
export function ShoppingOpenList({ session, view, userId, groups, mode, learnedOrder, pendingIds, onMode, onOpenAisles, onOpenStats, onOpenTemplates }: Props) {
	const { activeItems, inStore } = view;

	function reorder(group: ItemGroup, from: number, to: number) {
		session.reorder(groups.flatMap((entry) => (entry === group ? moveItem(entry.items, from, to) : entry.items)).map((item) => item.id));
	}

	return (
		<section className="min-w-0" aria-labelledby="sl-open-title">
			<div className="flex items-center justify-between gap-3">
				<h2 id="sl-open-title" className="m-0 flex items-baseline gap-2 text-[19px] font-semibold text-(--sl-ink)">
					Offen
					{activeItems.length > 0 && <span className="text-[13px] font-normal tabular-nums text-(--sl-ink-3)">{activeItems.length}</span>}
				</h2>
				<div className={seg} role="group" aria-label="Ansicht">
					<button type="button" className={segOption(mode === 'aisles')} aria-pressed={mode === 'aisles'} onClick={() => onMode('aisles')} title="Nach Supermarkt-Gängen gruppieren">
						Gänge
					</button>
					<button type="button" className={segOption(mode === 'custom')} aria-pressed={mode === 'custom'} onClick={() => onMode('custom')} title="Eigene Reihenfolge, per Ziehen sortierbar">
						Manuell
					</button>
				</div>
			</div>

			{view.loading && !view.items.length ? (
				<Skeleton />
			) : !activeItems.length ? (
				<NothingOpen view={view} onReactivate={session.reactivate} onOpenStats={onOpenStats} onOpenTemplates={onOpenTemplates} />
			) : (
				<>
					{groups.map((group) => (
						<Group key={group.id} group={group} onReorder={(from, to) => reorder(group, from, to)} onDragging={session.setDragging}>
							<Entries items={group.items} keyOf={(item) => item.id} transition={slideRow}>
								{(item, ref) => (
									<ShoppingItemRow
										item={item}
										isPending={pendingIds.has(item.id)}
										isCompleting={view.completingIds.has(item.id)}
										isHighlighted={view.flash?.id === item.id}
										sortable={group.items.length > 1 && !(inStore && mode === 'aisles')}
										isNew={view.newIds.has(item.id)}
										creatorName={view.isShared && item.created_by && item.created_by !== userId ? item.created_by_name : null}
										onToggle={session.completeItem}
										onEdit={(entry) => session.edit(entry.id)}
										onDelete={session.deleteItem}
										onMissing={inStore ? session.markMissing : null}
										ref={ref}
									/>
								)}
							</Entries>
						</Group>
					))}
					{mode === 'aisles' && learnedOrder && groups.length > 1 && (
						<button
							type="button"
							className="mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-full px-1 text-left text-xs text-(--sl-ink-3) transition hover:text-(--sl-ink) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
							onClick={onOpenAisles}
							aria-haspopup="dialog"
						>
							<Icon name="path" className="h-4 w-4" />
							<span>
								Gänge nach {view.habits.trips} Einkäufen gelernt. <span className="underline underline-offset-2">Ansehen</span>
							</span>
						</button>
					)}
					{inStore ? (
						<p className={`${hint} flex items-center gap-1`}>
							Antippen hakt ab, <Icon name="prohibit" className="h-4 w-4" label="das Zeichen rechts" /> heißt: gab’s nicht.
						</p>
					) : (
						<p className={`${hint} sm:hidden`}>Antippen hakt ab, nach links wischen löscht.</p>
					)}
				</>
			)}
		</section>
	);
}

interface GroupProps {
	group: ItemGroup;
	onReorder: (from: number, to: number) => void;
	onDragging: (dragging: boolean) => void;
	children: ReactNode;
}

function Group({ group, onReorder, onDragging, children }: GroupProps) {
	const list = useRef<HTMLUListElement>(null);
	const reorder = useEffectEvent(onReorder);
	const setDragging = useEffectEvent(onDragging);

	useEffect(() => pointerSortable(list.current!, { onReorder: reorder, onDragStateChange: setDragging }).destroy, []);

	return (
		<>
			{group.icon && (
				<h3 className={`${kicker} mb-0 mt-4 flex items-center gap-1.5 px-1`}>
					<Icon name={group.icon} className="h-4 w-4" />
					{group.label}
					<span className="font-normal tabular-nums tracking-normal">{group.items.length}</span>
				</h3>
			)}
			<ul className={`${card} sl-rows m-0 list-none overflow-hidden p-0 ${group.icon ? 'mt-1.5' : 'mt-3'}`} ref={list}>
				{children}
			</ul>
		</>
	);
}

function Skeleton() {
	return (
		<ul className={`${card} sl-rows m-0 mt-3 list-none overflow-hidden p-0`} aria-label="Lade Einkaufsliste">
			{[0, 1, 2, 3].map((row) => (
				<li key={row} className="sl-row flex min-h-14 items-center gap-4 px-4">
					<span className="h-6 w-6 animate-pulse rounded-full bg-(--sl-fill)" />
					<span className="h-4 animate-pulse rounded bg-(--sl-fill)" style={{ width: `${40 + ((row * 23) % 35)}%` }} />
				</li>
			))}
		</ul>
	);
}

interface NothingOpenProps {
	view: ShoppingView;
	onReactivate: (item: ShoppingListItem) => void;
	onOpenStats: () => void;
	onOpenTemplates: () => void;
}

function NothingOpen({ view, onReactivate, onOpenStats, onOpenTemplates }: NothingOpenProps) {
	const { asideItems, purchasedItems, recentlyDone, quickPicks, myStats } = view;
	const templates = (
		<button type="button" className={chip(false)} onClick={onOpenTemplates} aria-haspopup="dialog">
			<Icon name="cooking-pot" className="h-4 w-4 text-(--sl-ink-3)" />
			Vorlagen
		</button>
	);

	return (
		<div className={`${card} mt-3 px-5 py-8 text-center`}>
			<span className="sl-well mx-auto flex h-12 w-12 items-center justify-center rounded-full text-(--sl-ink-2)">
				<Icon name={purchasedItems.length ? 'check' : 'basket'} className="h-6 w-6" />
			</span>
			<h3 className="m-0 mt-3 text-[15px] font-semibold text-(--sl-ink)">
				{asideItems.length ? 'Mehr gab’s nicht' : purchasedItems.length ? 'Alles erledigt' : 'Die Liste ist leer'}
			</h3>
			{recentlyDone.length > 0 && view.tripJustDone && myStats ? (
				<>
					<p className="m-0 mt-1 text-[13px] text-(--sl-ink-3)">
						Dein Einkauf: {myStats.tripItems} Artikel, <strong className="font-semibold text-(--sl-ink)">+{myStats.tripPoints} Punkte</strong>
					</p>
					<button type="button" className={`${btnPrimary} mt-4`} onClick={onOpenStats}>
						<Icon name="trophy" className="h-4 w-4" />
						Rangliste ansehen
					</button>
				</>
			) : recentlyDone.length > 0 ? (
				<p className="m-0 mt-1 text-[13px] text-(--sl-ink-3)">Alles im Wagen.</p>
			) : quickPicks.length > 0 ? (
				<>
					<p className="m-0 mt-1 text-[13px] text-(--sl-ink-3)">Schnell wieder hinzufügen:</p>
					<div className="mt-4 flex flex-wrap justify-center gap-2">
						{quickPicks.map((pick) => (
							<button key={pick.id} type="button" className={chip(false)} onClick={() => onReactivate(pick)}>
								<Icon name="plus" className="h-4 w-4 text-(--sl-ink-3)" />
								{pick.name}
							</button>
						))}
						{templates}
					</div>
				</>
			) : (
				<>
					<p className="mx-auto mb-0 mt-1 max-w-sm text-[13px] leading-snug text-(--sl-ink-3)">
						Mehrere Artikel gehen auf einmal, zum Beispiel „Brot, 2 Milch, 500g Hack“.
					</p>
					<div className="mt-4">{templates}</div>
				</>
			)}
		</div>
	);
}
