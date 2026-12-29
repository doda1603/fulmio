import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { useState, type RefCallback } from 'react';
import type { ShoppingListItem } from '$lib/shoppingListService';
import { matchScore } from '$lib/shoppingInput';
import { Entries } from '$lib/react/Entries';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { slide, usePresence } from '$lib/react/transitions';
import { Icon } from '../ui/Icon';
import { btnGlass, card, input } from './ui';

interface Actions {
	pendingIds: ReadonlySet<string>;
	onReactivate: (item: ShoppingListItem) => void;
	onDelete: (item: ShoppingListItem) => void;
}

interface Props extends Actions {
	items: ShoppingListItem[];
	onClearAll: () => void;
}

const FILTER_MIN_ITEMS = 12;
// The page scrolls, not a box inside it: a list in a list is hard to move on a phone.
const PAGE_SIZE = 25;

const slideOpen = slide(200);
const slideRow = slide(180);

const relativeFormatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
const dateFormatter = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: '2-digit' });

function formatRelativeTime(value: string): string {
	const at = Date.parse(value);
	if (Number.isNaN(at)) return '';
	const minutes = Math.round((at - Date.now()) / 60_000);
	if (Math.abs(minutes) < 1) return t`gerade eben`;
	if (Math.abs(minutes) < 60) return relativeFormatter.format(minutes, 'minute');
	const hours = Math.round(minutes / 60);
	if (Math.abs(hours) < 24) return relativeFormatter.format(hours, 'hour');
	const days = Math.round(hours / 24);
	if (Math.abs(days) < 7) return relativeFormatter.format(days, 'day');
	return dateFormatter.format(at);
}

/** Everything bought before the current trip, folded away until it is asked for. */
export function ShoppingPurchasedList({ items, pendingIds, onReactivate, onDelete, onClearAll }: Props) {
	const [open, setOpen] = useState(false);
	const [filter, setFilter] = useState('');
	const [shown, setShown] = useState(PAGE_SIZE);
	const [mounted, section] = usePresence(open, slideOpen);

	const sorted = [...items].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
	const matching = filter.trim() ? sorted.filter((item) => matchScore(filter, item.name) > 0) : sorted;
	const visible = matching.slice(0, shown);

	if (!items.length) return null;

	return (
		<section className={`${card} overflow-hidden`}>
			<button
				type="button"
				className="flex min-h-14 w-full items-center gap-3 px-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--sl-focus)"
				onClick={() => setOpen(!open)}
				aria-expanded={open}
				aria-controls="purchased-section"
			>
				<span className="sl-well flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-(--sl-ink-2)">
					<Icon name="clock-counter-clockwise" className="h-[18px] w-[18px]" />
				</span>
				<span className="flex-1 text-[15px] font-semibold text-(--sl-ink)">
					{t`Früher gekauft`}{' '}<span className="font-normal tabular-nums text-(--sl-ink-3)">{items.length}</span>
				</span>
				<Icon name="caret-down" className={`h-4 w-4 text-(--sl-ink-3) transition-transform ${open ? 'rotate-180' : ''}`} />
			</button>

			{mounted && (
				<div id="purchased-section" ref={section}>
					<StillWhenClosed open={open}>
						{items.length >= FILTER_MIN_ITEMS && (
							<div className="px-3 pb-3">
								<input
									type="search"
									placeholder={t`Früher Gekauftes durchsuchen`}
									aria-label={t`Früher Gekauftes durchsuchen`}
									enterKeyHint="search"
									className={input}
									value={filter}
									onChange={(event) => {
										setFilter(event.target.value);
										setShown(PAGE_SIZE);
									}}
								/>
							</div>
						)}
						<ul className="sl-rows m-0 list-none border-t border-(--sl-line) p-0">
							<Entries items={visible} keyOf={(item) => item.id} transition={slideRow}>
								{(item, ref) => <PurchasedRow item={item} isPending={pendingIds.has(item.id)} onReactivate={onReactivate} onDelete={onDelete} ref={ref} />}
							</Entries>
							{visible.length === 0 && <li className="px-5 py-6 text-center text-sm text-(--sl-ink-3)">{t`Nichts gefunden.`}</li>}
						</ul>
						{matching.length > shown && (
							<div className="border-t border-(--sl-line) p-3 text-center">
								<button type="button" className={btnGlass} onClick={() => setShown(shown + PAGE_SIZE)}>
									{t`Weitere anzeigen`}{' '}<span className="tabular-nums text-(--sl-ink-3)">{matching.length - shown}</span>
								</button>
							</div>
						)}
						<div className="flex items-center justify-between gap-3 border-t border-(--sl-line) py-2 pl-4 pr-2 text-xs leading-snug text-(--sl-ink-3)">
							<span>{t`Antippen setzt es wieder auf die Liste. Beim Tippen erscheint es als Vorschlag.`}</span>
							<button
								type="button"
								className="inline-flex h-10 shrink-0 items-center rounded-full px-3 font-medium text-(--sl-down) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
								onClick={onClearAll}
							>
								{t`Alle löschen`}
							</button>
						</div>
					</StillWhenClosed>
				</div>
			)}
		</section>
	);
}

interface RowProps extends Omit<Actions, 'pendingIds'> {
	item: ShoppingListItem;
	isPending: boolean;
	ref: RefCallback<HTMLElement>;
}

function PurchasedRow({ item, isPending, onReactivate, onDelete, ref }: RowProps) {
	return (
		<li className="sl-row flex min-h-12 items-center gap-0.5 pl-1.5 pr-1.5" ref={ref}>
			<button
				type="button"
				className="flex min-w-0 flex-1 items-center self-stretch rounded-xl text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--sl-focus)"
				onClick={() => onReactivate(item)}
				aria-label={t`„${item.name}“ wieder auf die Liste setzen`}
				title={t`Wieder auf die Liste`}
			>
				<span className="flex h-11 w-11 shrink-0 items-center justify-center text-(--sl-ink-3)">
					<Icon name="plus" className="h-[18px] w-[18px]" />
				</span>
				<span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 py-2">
					<span className="break-words text-[15px] text-(--sl-ink-2)">{item.name}</span>
					{item.quantity && <span className="text-xs tabular-nums text-(--sl-ink-3)">{item.quantity}</span>}
					{isPending && (
						<span className="inline-flex items-center gap-1 text-[11px] font-medium text-(--sl-warn)">
							<span className="h-1.5 w-1.5 rounded-full bg-(--sl-warn)" />
							{t`ausstehend`}
						</span>
					)}
				</span>
				<span className="shrink-0 pl-2 text-xs text-(--sl-ink-4)">{formatRelativeTime(item.updated_at)}</span>
			</button>
			<button
				type="button"
				className="flex h-11 w-10 shrink-0 items-center justify-center rounded-full text-(--sl-ink-4) transition hover:text-(--sl-down) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
				onClick={() => onDelete(item)}
				title={t`Endgültig löschen`}
				aria-label={t`„${item.name}“ endgültig löschen`}
			>
				<Icon name="trash" className="h-[18px] w-[18px]" />
			</button>
		</li>
	);
}
