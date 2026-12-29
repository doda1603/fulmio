import { t } from '@lingui/core/macro';
import type { TodayHint } from '$lib/dashboardInsights';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import css from './TodayRail.module.css';

export function TodayRail({ hints }: { hints: TodayHint[] }) {
	if (!hints.length) return null;
	return (
		<section aria-label={t`Heute wichtig`} className={css.today}>
			<ul className={css.todayList}>
				{hints.map((hint) => (
					<li key={hint.id} className="shrink-0 snap-start">
						<PageLink href={hint.href} className={css.chip}>
							<span className={css.chipIcon}>
								<Icon name={hint.glyph} className="h-5 w-5" duotone />
							</span>
							<span className="min-w-0">
								<span className={css.chipTitle}>{hint.title}</span>
								<span className={css.chipDetail}>{hint.detail}</span>
							</span>
						</PageLink>
					</li>
				))}
			</ul>
		</section>
	);
}
