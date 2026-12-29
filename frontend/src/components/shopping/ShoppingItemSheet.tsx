import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState } from 'react';
import { SHOPPING_CATEGORIES, categoryIdFor } from '$lib/shoppingCategories';
import type { ShoppingListItem } from '$lib/shoppingListService';
import type { ItemEdit } from '$lib/shoppingSession';
import { Icon } from '../ui/Icon';
import { DialogContent, ShoppingDialog } from './ShoppingDialog';
import { btnPrimary, input, label } from './ui';

interface Actions {
	onSave: (item: ShoppingListItem, edit: ItemEdit) => void;
	onDelete: (item: ShoppingListItem) => void;
	/** The store does not have it. Saves the fields as well. */
	onMissing: (item: ShoppingListItem, edit: ItemEdit) => void;
}

interface Props extends Actions {
	/** The item being edited, null closes the sheet. */
	item: ShoppingListItem | null;
	onClose: () => void;
}

export function ShoppingItemSheet({ item, onClose, ...actions }: Props) {
	return (
		<ShoppingDialog open={item !== null} onClose={onClose}>
			{/* Keyed: a refresh of the same item must not reset the fields, another item must */}
			{item && <ItemForm key={item.id} item={item} {...actions} />}
		</ShoppingDialog>
	);
}

function ItemForm({ item, onSave, onDelete, onMissing }: Actions & { item: ShoppingListItem }) {
	const [name, setName] = useState(item.name);
	const [quantity, setQuantity] = useState(item.quantity ?? '');
	const [category, setCategory] = useState(() => categoryIdFor(item));
	const nameInput = useRef<HTMLInputElement>(null);

	const edit: ItemEdit = category === categoryIdFor(item) ? { name, quantity } : { name, quantity, category };

	// With a mouse straight into the name. Not on touch: the keyboard would cover
	// quantity and aisle, which are changed just as often.
	useEffect(() => {
		if (window.matchMedia?.('(pointer: fine)').matches) nameInput.current?.select();
	}, []);

	return (
		<DialogContent
			title={t`Artikel bearbeiten`}
			footer={
				<>
					<button
						type="button"
						className="mr-auto inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-(--sl-down) transition active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
						onClick={() => onDelete(item)}
					>
						<Icon name="trash" className="h-[18px] w-[18px]" />
						{t`Löschen`}
					</button>
					<button type="submit" form="item-form" className={btnPrimary}>
						{t`Speichern`}
					</button>
				</>
			}
		>
			<form
				id="item-form"
				className="flex flex-col gap-4 pt-1"
				onSubmit={(event) => {
					event.preventDefault();
					onSave(item, edit);
				}}
			>
				<div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
					<div>
						<label htmlFor="item-name" className={label}>
							{t`Name`}
						</label>
						<input
							id="item-name"
							type="text"
							maxLength={255}
							className={input}
							autoComplete="off"
							autoCapitalize="sentences"
							enterKeyHint="done"
							value={name}
							onChange={(event) => setName(event.target.value)}
							ref={nameInput}
						/>
					</div>
					<div>
						<label htmlFor="item-quantity" className={label}>
							{t`Menge`}
						</label>
						<input
							id="item-quantity"
							type="text"
							maxLength={100}
							className={input}
							placeholder={t`z.B. 2`}
							autoComplete="off"
							enterKeyHint="done"
							value={quantity}
							onChange={(event) => setQuantity(event.target.value)}
						/>
					</div>
				</div>

				<button type="button" className="sl-option flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left" onClick={() => onMissing(item, edit)}>
					<Icon name="prohibit" className="h-5 w-5 shrink-0 text-(--sl-ink-3)" />
					<span className="min-w-0">
						<span className="block text-[15px] font-medium text-(--sl-ink)">{t`Gab’s nicht`}</span>
						<span className="block text-[13px] leading-snug text-(--sl-ink-3)">{t`Aus dem Weg, beim nächsten Einkauf wieder da`}</span>
					</span>
				</button>

				<fieldset className="m-0 border-0 p-0">
					<legend className={`${label} p-0`}>{t`Gang im Supermarkt`}</legend>
					<div className="grid grid-cols-2 gap-2">
						{SHOPPING_CATEGORIES.map((option) => {
							const chosen = category === option.id;
							return (
								<label key={option.id} className={`sl-option flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl px-3 py-2 ${chosen ? 'sl-option-on' : ''}`}>
									<input type="radio" name="item-category" className="sr-only" value={option.id} checked={chosen} onChange={() => setCategory(option.id)} />
									<Icon name={option.icon} className={`h-[18px] w-[18px] ${chosen ? 'text-(--sl-ink)' : 'text-(--sl-ink-3)'}`} />
									<span className="min-w-0 text-[13px] font-medium leading-tight text-(--sl-ink)">{option.label}</span>
								</label>
							);
						})}
					</div>
				</fieldset>
			</form>
		</DialogContent>
	);
}
