import { t } from '@lingui/core/macro';
import { currentUser } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AiConsentPage } from '../components/account/AiConsentPage';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';

export function Component() {
	return (
		<>
			<title>{t`KI und deine Daten | Fulmio`}</title>
			<AuthGuard>
				<AuthNavbar />
				<AiConsentPage user={useStore(currentUser)} />
				<Footer />
			</AuthGuard>
		</>
	);
}
