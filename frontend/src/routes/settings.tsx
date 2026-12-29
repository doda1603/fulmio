import { t } from '@lingui/core/macro';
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
				<SettingsPage />
				<Footer />
			</AuthGuard>
		</>
	);
}
