import { t } from '@lingui/core/macro';
import { FullPageMessage } from './FullPageMessage';

export function NotFound() {
	return (
		<>
			<title>{t`Seite nicht gefunden | Fulmio`}</title>
			<FullPageMessage tone="error" title={t`Fehler 404`} text={t`Diese Seite gibt es nicht.`} />
		</>
	);
}
