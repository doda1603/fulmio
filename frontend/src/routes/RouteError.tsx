import { t } from '@lingui/core/macro';
import { useLocation, useNavigate, useRouteError } from 'react-router';
import { isOffline } from '$lib/offlineService';
import { useStore } from '$lib/react/useStore';
import { PageCrash } from '../components/ui/PageCrash';
import { FullPageMessage } from './FullPageMessage';

/** The file of a page did not arrive. Browsers word it differently, none has a name for it. */
const NOT_LOADED = /dynamically imported module|importing a module script|module script failed|unable to preload/i;

/**
 * Stands in for a page that threw while rendering or could not be loaded, instead of a blank
 * app. The next page starts without the error.
 */
export function RouteError() {
	const error = useRouteError();
	const location = useLocation();
	const navigate = useNavigate();
	const offline = useStore(isOffline);

	if (offline) {
		return (
			<FullPageMessage
				tone="offline"
				title="Offline"
				text={t`Keine Internetverbindung. Die App benötigt eine Verbindung für diese Aktion.`}
				back
			/>
		);
	}
	if (error instanceof Error && NOT_LOADED.test(error.message)) {
		return <FullPageMessage tone="error" title={t`Seite nicht geladen`} text={t`Die Seite konnte nicht geladen werden. Prüfe dein Netz und versuch es noch einmal.`} />;
	}
	// Going to the same address again clears the error and renders the page anew
	return <PageCrash error={error} onRetry={() => navigate(location, { replace: true, preventScrollReset: true })} />;
}
