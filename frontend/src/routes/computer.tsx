import { t } from '@lingui/core/macro';
import { isAuthenticated } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { ComputerPage } from '../components/getApp/ComputerPage';

/** The address people pass on, so it is open to everybody and must not change. */
export function Component() {
	const signedIn = useStore(isAuthenticated);
	return (
		<>
			<title>{t`Fulmio für den Computer`}</title>
			{signedIn && <AuthNavbar />}
			<ComputerPage />
			<Footer />
		</>
	);
}
