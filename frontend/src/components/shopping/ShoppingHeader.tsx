import { t } from '@lingui/core/macro';
import { useState } from 'react';
import type { IconName } from '$lib/icons/glyphs';
import { Icon } from '../ui/Icon';
import { btnRound, kicker } from './ui';

export interface MenuEntry {
	icon: IconName;
	text: string;
	danger?: boolean;
	onClick: () => void;
}

interface Props {
	title: string;
	/** Entries of the menu in groups, a line between them. */
	menu: MenuEntry[][];
	onSwitchList: () => void;
}

export function ShoppingHeader({ title, menu, onSwitchList }: Props) {
	const [open, setOpen] = useState(false);

	return (
		// Lifted so its menu is not covered by the cards below
		<header className="relative z-40 flex items-end gap-3">
			<button
				type="button"
				className="group min-w-0 flex-1 rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--sl-focus)"
				onClick={onSwitchList}
				aria-haspopup="dialog"
				aria-label={t`Liste wechseln, aktuell ${title}`}
			>
				<p className={`${kicker} m-0`}>{t`Einkaufsliste`}</p>
				<h1 className="sl-display m-0 mt-1 flex items-center gap-2 text-[30px] leading-none text-(--sl-ink) sm:text-[42px]">
					<span className="truncate pb-1">{title}</span>
					<Icon name="caret-down" className="h-5 w-5 shrink-0 text-(--sl-ink-3) transition group-hover:translate-y-0.5" />
				</h1>
			</button>

			<div className="relative shrink-0">
				<button type="button" className={btnRound} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={t`Weitere Aktionen`}>
					<Icon name="dots-three-vertical" className="h-5 w-5" />
				</button>
				{open && (
					<>
						<button type="button" className="fixed inset-0 z-30 cursor-default" aria-label={t`Menü schließen`} tabIndex={-1} onClick={() => setOpen(false)} />
						<div className="sl-menu absolute right-0 top-full z-40 mt-2 w-60 overflow-hidden rounded-2xl py-1.5" role="menu">
							{menu
								.filter((group) => group.length > 0)
								.map((group, index) => (
									<MenuGroup key={index} entries={group} divided={index > 0} onDone={() => setOpen(false)} />
								))}
						</div>
					</>
				)}
			</div>
		</header>
	);
}

function MenuGroup({ entries, divided, onDone }: { entries: MenuEntry[]; divided: boolean; onDone: () => void }) {
	return (
		<>
			{divided && <div className="my-1.5 border-t border-(--sl-line)" role="separator" />}
			{entries.map(({ icon, text, danger, onClick }) => (
				<button
					key={text}
					type="button"
					role="menuitem"
					className={`flex min-h-11 w-full items-center gap-3 px-4 text-left text-sm font-medium transition hover:bg-(--sl-fill) focus-visible:bg-(--sl-fill) focus-visible:outline-none ${danger ? 'text-(--sl-down)' : 'text-(--sl-ink)'}`}
					onClick={() => {
						onDone();
						onClick();
					}}
				>
					<Icon name={icon} className={`h-[18px] w-[18px] ${danger ? '' : 'text-(--sl-ink-3)'}`} />
					{text}
				</button>
			))}
		</>
	);
}
