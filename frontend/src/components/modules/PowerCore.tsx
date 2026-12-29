import { t } from '@lingui/core/macro';
import type { CSSProperties } from 'react';
import type { ModulePermissions } from '$lib/authService';
import type { SectorGroup } from '$lib/moduleSelection';
import css from './PowerCore.module.css';

interface Props {
	groups: SectorGroup[];
	selection: ModulePermissions;
	active: number;
	allowed: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Counter with one segment per allowed module, in the color of its sector */
export function PowerCore({ groups, selection, active, allowed }: Props) {
	return (
		<div className={css.core} role="img" aria-label={t`${active} von ${allowed} Modulen aktiv`}>
			<div className={css.coreReadout} aria-hidden="true">
				<span className={css.coreNum}>{pad(active)}</span>
				<span className={css.coreOf}>/{pad(allowed)}</span>
				<span className={css.coreLabel}>
					{t`Module`}
					<br />
					online
				</span>
			</div>
			<div className={css.coreBar} aria-hidden="true">
				{groups.flatMap(({ sector, modules }) =>
					modules.map((m) => <span key={m.key} className={`${css.seg} ${selection[m.key] ? css.segOn : ''}`} style={{ '--hue': sector.hue } as CSSProperties} />)
				)}
			</div>
		</div>
	);
}
