import { t } from '@lingui/core/macro';
import { currentUser } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { NotificationsPage } from '../components/push/NotificationsPage';

export function Component() {
	return (
		<>
			<title>{t`Benachrichtigungen | Fulmio`}</title>
			<AuthGuard>
				<AuthNavbar />
				<NotificationsPage user={useStore(currentUser)} />
				<Footer />
			</AuthGuard>
		</>
	);
}
