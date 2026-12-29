import { t } from '@lingui/core/macro';
import { Icon } from '../ui/Icon';
import { caption } from './ui';
import { WidgetCard } from './WidgetCard';

/** Nothing to preview, only the way there. */
export function ForexPreview() {
	return (
		<WidgetCard href="/forex" title={t`Währungen`} module="forex" accent="blue">
			<p className={`${caption} m-0`}>{t`Beträge umrechnen`}</p>
			<Icon name="arrow-right" className="mt-auto h-5 w-5 self-end text-gray-500 transition-transform duration-200 group-hover:translate-x-1 dark:text-gray-400" duotone />
		</WidgetCard>
	);
}
