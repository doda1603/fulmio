import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { menu, menuItem } from './ui';

interface Props {
	label: string;
	/** Look of the round button, the menu below it is always the same. */
	buttonClass: string;
	className?: string;
	items: { text: string; onSelect: () => void }[];
}

/** Three dots with a menu below. A tap anywhere else closes it. */
export function ActionMenu({ label, buttonClass, className = 'relative', items }: Props) {
	const [open, setOpen] = useState(false);
	return (
		<div className={className}>
			<button type="button" onClick={() => setOpen(!open)} className={buttonClass} aria-label={label} aria-haspopup="menu" aria-expanded={open}>
				<svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
					<path d="M12 6.75a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 6.75a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 6.75a1.5 1.5 0 110-3 1.5 1.5 0 010 3z" />
				</svg>
			</button>
			{open && (
				<>
					<button type="button" className="fixed inset-0 z-30 cursor-default" aria-label={t`Menü schließen`} tabIndex={-1} onClick={() => setOpen(false)} />
					<div className={menu} role="menu">
						{items.map((item) => (
							<button
								key={item.text}
								type="button"
								role="menuitem"
								className={menuItem()}
								onClick={() => {
									setOpen(false);
									item.onSelect();
								}}
							>
								{item.text}
							</button>
						))}
					</div>
				</>
			)}
		</div>
	);
}
