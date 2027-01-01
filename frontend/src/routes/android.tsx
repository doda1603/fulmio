import { t } from '@lingui/core/macro';
import { isAuthenticated } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { AndroidPage } from '../components/getApp/AndroidPage';

/** The address people pass on, so it is open to everybody and must not change. */
export function Component() {
	const signedIn = useStore(isAuthenticated);
	return (
		<>
			<title>{t`Fulmio für Android`}</title>
			{signedIn && <AuthNavbar />}
			<AndroidPage />
			<Footer />
		</>
	);
}
