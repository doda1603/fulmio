import { t } from '@lingui/core/macro';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { ForexPage } from '../components/forex/ForexPage';
import { Footer } from '../components/Footer';
import { ModuleGuard } from '../components/ModuleGuard';

export function Component() {
	return (
		<>
			<title>{t`Fulmio - Währungsrechner`}</title>
			<AuthGuard>
				<ModuleGuard module="forex">
					<AuthNavbar />
					<div className="min-h-screen bg-gradient-to-br from-indigo-50 via-white to-cyan-50 dark:from-gray-900 dark:via-gray-900 dark:to-gray-800 transition-colors">
						<div className="container mx-auto px-4 py-6 sm:py-8">
							<ForexPage />
						</div>
					</div>
					<Footer />
				</ModuleGuard>
			</AuthGuard>
		</>
	);
}
