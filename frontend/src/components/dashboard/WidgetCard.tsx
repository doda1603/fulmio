import { t } from '@lingui/core/macro';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import { SELECTABLE_MODULES, type SelectableModuleKey } from '$lib/moduleCatalog';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { ACCENTS, type Accent } from './ui';
import css from './WidgetCard.module.css';

interface Props {
	href: string;
	title: string;
	/** Module key from the catalog; the icon comes from there as in the module selection */
	module: SelectableModuleKey;
	accent: Accent;
	/** Small note on the right of the title */
	badge?: ReactNode;
	/** The content has links of its own. Links cannot stand in a link, so the one of the card then lies below them. */
	linksInside?: boolean;
	children: ReactNode;
}

// The light spot follows the mouse inside the card
function trackPointer(event: PointerEvent<HTMLElement>) {
	if (event.pointerType !== 'mouse') return;
	const card = event.currentTarget;
	const box = card.getBoundingClientRect();
	card.style.setProperty('--spot-x', `${event.clientX - box.left}px`);
	card.style.setProperty('--spot-y', `${event.clientY - box.top}px`);
}

export function WidgetCard({ href, title, module, accent, badge, linksInside, children }: Props) {
	const glyph = SELECTABLE_MODULES.find((m) => m.key === module)?.glyph ?? 'squares-four';
	const frame = { className: `${css.card} group`, style: { '--glow': ACCENTS[accent].glow } as CSSProperties, onPointerMove: trackPointer };
	const inside = (
		<>
			<span className={css.cardEdge} aria-hidden="true" />
			<div className={`${css.cardBody} ${linksInside ? css.through : ''}`}>
				<span className={css.cardSpot} aria-hidden="true" />
				{linksInside && <PageLink href={href} className={css.cover} aria-label={t`${title} öffnen`} />}
				<div className="relative flex items-center gap-2.5">
					<div className={css.icon} aria-hidden="true">
						<Icon name={glyph} className="h-6 w-6" duotone />
					</div>
					<h3 className={css.title}>{title}</h3>
					{badge && <div className="ml-auto shrink-0">{badge}</div>}
				</div>
				<div className="@container relative mt-3 flex min-h-0 flex-1 flex-col">{children}</div>
			</div>
		</>
	);
	return linksInside ? (
		<div {...frame}>{inside}</div>
	) : (
		<PageLink href={href} {...frame}>
			{inside}
		</PageLink>
	);
}
