import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import type { ShoppingListItem } from '$lib/shoppingListService';
import { Entries } from '$lib/react/Entries';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { slide } from '$lib/react/transitions';
import { card, kicker } from './ui';

interface Props {
	id: string;
	title: string;
	items: ShoppingListItem[];
	pendingIds: ReadonlySet<string>;
	/** Row that lights up for a moment. */
	highlightId?: string;
	/** In front of every name. */
	mark: ReactNode;
	nameClass: string;
	/** What a tap does, "„…“ wieder auf die Liste setzen". */
	/** What a tap does, said for the item of this name */
	action: (name: string) => string;
	tooltip?: string;
	onReturn: (item: ShoppingListItem) => void;
	/** Below the list. */
	children?: ReactNode;
}

/** Items that are off the list for now, a tap brings them back: in the cart, or not in the store. */
export function ShoppingReturnList({ id, title, items, pendingIds, highlightId, mark, nameClass, action, tooltip, onReturn, children }: Props) {
	const slideRow = slide(useReducedMotion() ? 0 : 180);

	return (
		<section className="min-w-0" aria-labelledby={id}>
			<h2 id={id} className={`${kicker} m-0 flex items-baseline justify-between gap-3 px-1`}>
				<span>
					{title} <span className="font-normal tabular-nums tracking-normal">{items.length}</span>
				</span>
				<span className="font-normal normal-case tracking-normal">{t`Antippen holt zurück`}</span>
			</h2>
			<ul className={`${card} sl-rows m-0 mt-2 list-none overflow-hidden p-0`}>
				<Entries items={items} keyOf={(item) => item.id} transition={slideRow}>
					{(item, ref) => (
						<li className="sl-row" data-sort-item={item.id} ref={ref}>
							<button
								type="button"
								className={`flex min-h-12 w-full items-center gap-0.5 pl-1.5 pr-4 text-left transition-colors duration-500 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--sl-focus) ${highlightId === item.id ? 'sl-row-flash' : ''}`}
								onClick={() => onReturn(item)}
								aria-label={action(item.name)}
								title={tooltip}
							>
								<span className="flex h-11 w-11 shrink-0 items-center justify-center">{mark}</span>
								<span className={`min-w-0 flex-1 truncate text-[15px] ${nameClass}`}>{item.name}</span>
								{item.quantity && <span className="shrink-0 text-xs tabular-nums text-(--sl-ink-3)">{item.quantity}</span>}
								{pendingIds.has(item.id) && <span className="ml-2 h-1.5 w-1.5 shrink-0 rounded-full bg-(--sl-warn)" title={t`Noch nicht synchronisiert`} />}
							</button>
						</li>
					)}
				</Entries>
			</ul>
			{children}
		</section>
	);
}
