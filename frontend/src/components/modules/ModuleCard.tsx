import { t } from '@lingui/core/macro';
import type { CSSProperties } from 'react';
import type { ModuleEntry } from '$lib/moduleSelection';
import { Icon } from '../ui/Icon';
import css from './ModuleCard.module.css';

interface Props {
	module: ModuleEntry;
	/** neon color of the sector as `r g b` */
	hue: string;
	on: boolean;
	/** differs from the saved state, saving in progress */
	pending: boolean;
	/** sequence number for the code and the fade-in */
	index: number;
	onToggle: () => void;
}

export function ModuleCard({ module, hue, on, pending, index, onToggle }: Props) {
	const taglineId = `cy-tag-${module.key}`;
	return (
		<button
			type="button"
			role="switch"
			aria-checked={on}
			aria-label={module.name}
			aria-describedby={taglineId}
			className={`${css.card} ${on ? css.cardOn : ''}`}
			style={{ '--hue': hue, '--i': index } as CSSProperties}
			onClick={onToggle}
		>
			<span className={css.cardEdge} aria-hidden="true" />
			<span className={css.cardBody}>
				<span className={css.cardHead}>
					<span className={css.glyph} aria-hidden="true">
						<Icon name={module.glyph} className="h-6 w-6" duotone={on} />
					</span>
					<span className={css.code} aria-hidden="true">
						M-{String(index + 1).padStart(2, '0')}
					</span>
				</span>
				<span className={css.name}>{module.name}</span>
				<span id={taglineId} className={css.tagline}>
					{module.tagline}
				</span>
				<span className={css.cardFoot} aria-hidden="true">
					<span className={css.led} />
					<span className={css.state}>{pending ? t`Überträgt` : on ? 'Online' : 'Offline'}</span>
					<span className={css.switch}>
						<span className={css.knob} />
					</span>
				</span>
			</span>
		</button>
	);
}
