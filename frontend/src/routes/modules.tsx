import { t } from '@lingui/core/macro';
import { currentUser } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { ModulesPage } from '../components/modules/ModulesPage';

export function Component() {
	return (
		<>
			<title>{t`Modulauswahl | Fulmio`}</title>
			<AuthGuard>
				<AuthNavbar />
				<ModulesPage user={useStore(currentUser)} />
				<Footer />
			</AuthGuard>
		</>
	);
}
