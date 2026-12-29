import { t } from '@lingui/core/macro';
import { currentUser } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { SettingsPage } from '../components/settings/SettingsPage';

export function Component() {
	return (
		<>
			<title>{t`Einstellungen | Fulmio`}</title>
			<AuthGuard>
				<AuthNavbar />
				<SettingsPage user={useStore(currentUser)} />
				<Footer />
			</AuthGuard>
		</>
	);
}
