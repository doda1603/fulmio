import { t } from '@lingui/core/macro';
import { getCategory } from '$lib/shoppingCategories';
import { NO_HABITS, isOwnOrder, type ShoppingHabits } from '$lib/shoppingHabits';
import { Icon } from '../ui/Icon';
import { DialogContent, ShoppingDialog } from './ShoppingDialog';
import { card, seg, segOption } from './ui';

export type AisleMode = 'learned' | 'usual';

interface Props {
	open: boolean;
	habits: ShoppingHabits;
	mode: AisleMode;
	onModeChange: (mode: AisleMode) => void;
	onClose: () => void;
}

function explain({ trips }: ShoppingHabits, own: boolean, mode: AisleMode): string {
	if (own) {
		return mode === 'learned'
			? t`Gelernt aus ${trips} Einkäufen: So wird im Laden abgehakt. Neuere Einkäufe zählen mehr.`
			: t`Die übliche Reihenfolge, für jeden Laden gleich.`;
	}
	if (trips >= 3) return t`Aus ${trips} Einkäufen gelernt. Bisher passt die übliche Reihenfolge.`;
	return t`Hake im Laden ab, sobald etwas im Wagen liegt. Nach einigen Einkäufen richten sich die Gänge nach deinem Weg.`;
}

export function ShoppingAislesSheet({ open, habits, mode, onModeChange, onClose }: Props) {
	const own = isOwnOrder(habits.aisles);
	const aisles = (own && mode === 'learned' ? habits.aisles : NO_HABITS.aisles).map(getCategory);

	return (
		<ShoppingDialog open={open} onClose={onClose}>
			<DialogContent title={t`Reihenfolge der Gänge`}>
				<p className="m-0 text-sm leading-snug text-(--sl-ink-3)">{explain(habits, own, mode)}</p>
				{own && (
					<div className={`${seg} mt-3 w-full`} role="group" aria-label={t`Reihenfolge der Gänge`}>
						<button type="button" className={segOption(mode === 'learned')} aria-pressed={mode === 'learned'} onClick={() => onModeChange('learned')}>
							{t`Gelernt`}
						</button>
						<button type="button" className={segOption(mode === 'usual')} aria-pressed={mode === 'usual'} onClick={() => onModeChange('usual')}>
							{t`Standard`}
						</button>
					</div>
				)}
				<ol className={`${card} sl-rows m-0 mt-3 list-none overflow-hidden p-0`}>
					{aisles.map((aisle, index) => (
						<li key={aisle.id} className="flex min-h-11 items-center gap-3 px-4 text-[15px] text-(--sl-ink)">
							<span className="w-5 text-right text-xs tabular-nums text-(--sl-ink-3)">{index + 1}</span>
							<Icon name={aisle.icon} className="h-[18px] w-[18px] text-(--sl-ink-3)" />
							{aisle.label}
						</li>
					))}
				</ol>
			</DialogContent>
		</ShoppingDialog>
	);
}
