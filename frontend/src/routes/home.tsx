import { t } from '@lingui/core/macro';
import { currentUser } from '$lib/authService';
import { inviteActive } from '$lib/inviteSession';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { DashboardPage } from '../components/dashboard/DashboardPage';
import { Footer } from '../components/Footer';
import '../components/dashboard/dashboard.css';

export function Component() {
	return (
		<>
			<title>{useStore(inviteActive) ? t`Fulmio – Einladung` : t`Fulmio – Wetter, Finanzplan, Einkaufsliste & mehr in einer App`}</title>
			<AuthGuard>
				<Dashboard />
			</AuthGuard>
		</>
	);
}

function Dashboard() {
	return (
		<>
			<AuthNavbar />
			<div className="cy-dash">
				<div className="cy-scan" aria-hidden="true" />
				<DashboardPage user={useStore(currentUser)} now={useStore(minuteClock)} />
				<Footer />
			</div>
		</>
	);
}
