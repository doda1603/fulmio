import { t } from '@lingui/core/macro';
import type { FpUi } from '../ui';

/* Note next to a heading while the "In heutigem Geld" switch converts the amounts below it */
export function HeutigTag({ ui }: { ui: FpUi }) {
	if (!ui.anzeige()?.heutig) return null;
	return (
		<>
			{' '}
			<span className="sa-hg">{t`in heutigem Geld`}</span>
		</>
	);
}
