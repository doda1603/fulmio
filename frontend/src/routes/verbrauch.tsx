import { t } from '@lingui/core/macro';
import { useLocation, useNavigate } from 'react-router';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { ConsumptionPage, type Navigate } from '../components/consumption/ConsumptionPage';
import { Footer } from '../components/Footer';
import { ModuleGuard } from '../components/ModuleGuard';

export function Component() {
	const { search } = useLocation();
	const goTo = useNavigate();

	const navigate: Navigate = (params, replace = false) => {
		// From the address bar: this may run after something was awaited
		const query = new URLSearchParams(window.location.search);
		for (const [key, value] of Object.entries(params)) {
			if (value) query.set(key, value);
			else query.delete(key);
		}
		goTo({ search: query.toString() }, { replace, preventScrollReset: replace });
	};

	return (
		<>
			<title>{t`Verbrauchstracker | Fulmio`}</title>
			<AuthGuard>
				<ModuleGuard module="consumption_tracker">
					<AuthNavbar />
					<ConsumptionPage search={search} navigate={navigate} />
					<Footer />
				</ModuleGuard>
			</AuthGuard>
		</>
	);
}
