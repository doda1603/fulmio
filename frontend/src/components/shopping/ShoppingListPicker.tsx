import { plural, t } from '@lingui/core/macro';
import type { IconName } from '$lib/icons/glyphs';
import type { ShoppingList } from '$lib/shoppingListService';
import { Icon } from '../ui/Icon';
import { DialogContent, ShoppingDialog } from './ShoppingDialog';
import { btnPrimary, kicker } from './ui';

interface Props {
	open: boolean;
	lists: ShoppingList[];
	currentList: ShoppingList | null;
	defaultLabel: string;
	userId: string;
	/** Items still to buy, null when unknown. */
	openCount: (list: ShoppingList | null) => number | null;
	onClose: () => void;
	onSelect: (list: ShoppingList | null) => void;
	onCreate: () => void;
}

export function ShoppingListPicker({ open, lists, currentList, defaultLabel, userId, openCount, onClose, onSelect, onCreate }: Props) {
	const shared = lists.filter((list) => (list.members?.length ?? 0) >= 2);
	const own = lists.filter((list) => !shared.includes(list));

	function membersLabel(list: ShoppingList): string {
		const others = list.members.filter((member) => member.user_id !== userId).map((member) => member.username);
		return others.length ? t`mit ${others.join(', ')}` : plural(list.members.length, { one: '# Mitglied', other: '# Mitglieder' });
	}

	const entry = (list: ShoppingList | null, title: string, subtitle: string, icon: IconName) => (
		<Entry
			key={list?.id ?? 'default'}
			title={title}
			subtitle={subtitle}
			icon={icon}
			count={openCount(list)}
			selected={(list?.id ?? null) === (currentList?.id ?? null)}
			onSelect={() => onSelect(list)}
		/>
	);

	return (
		<ShoppingDialog open={open} onClose={onClose}>
			<DialogContent
				title={t`Listen`}
				footer={
					<button type="button" className={`${btnPrimary} w-full`} onClick={onCreate}>
						<Icon name="plus" className="h-5 w-5" />
						{t`Neue Liste erstellen`}
					</button>
				}
			>
				<div className="flex flex-col gap-2 pt-1">
					{entry(null, defaultLabel, t`Standard-Einkaufsliste`, 'house')}
					{own.length > 0 && <p className={`${kicker} m-0 px-1 pt-2`}>{t`Eigene Listen`}</p>}
					{own.map((list) => entry(list, list.name, t`Nur du`, 'list-bullets'))}
					{shared.length > 0 && <p className={`${kicker} m-0 px-1 pt-2`}>{t`Geteilte Listen`}</p>}
					{shared.map((list) => entry(list, list.name, membersLabel(list), 'users'))}
				</div>
			</DialogContent>
		</ShoppingDialog>
	);
}

interface EntryProps {
	title: string;
	subtitle: string;
	icon: IconName;
	count: number | null;
	selected: boolean;
	onSelect: () => void;
}

function Entry({ title, subtitle, icon, count, selected, onSelect }: EntryProps) {
	return (
		<button
			type="button"
			className={`sl-option flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left ${selected ? 'sl-option-on' : ''}`}
			onClick={onSelect}
			aria-current={selected ? 'true' : undefined}
		>
			<span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${selected ? 'sl-volt' : 'sl-btn text-(--sl-ink-2)'}`}>
				<Icon name={icon} className="h-5 w-5" />
			</span>
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[15px] font-semibold text-(--sl-ink)">{title}</span>
				<span className="block truncate text-[13px] text-(--sl-ink-3)">{subtitle}</span>
			</span>
			{count ? <span className="shrink-0 text-[13px] tabular-nums text-(--sl-ink-3)">{t`${count} offen`}</span> : null}
			{selected && <Icon name="check" className="h-5 w-5 shrink-0 text-(--sl-ink)" label={t`Ausgewählt`} />}
		</button>
	);
}
