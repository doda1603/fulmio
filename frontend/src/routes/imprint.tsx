import { t } from '@lingui/core/macro';
import { isAuthenticated } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { Imprint } from '../components/legal/Imprint';

/** Open to everybody: the stores link here, and somebody without an account has to be able to read it. */
export function Component() {
	const signedIn = useStore(isAuthenticated);
	return (
		<>
			<title>{t`Impressum | Fulmio`}</title>
			{signedIn && <AuthNavbar />}
			<Imprint />
			<Footer />
		</>
	);
}
