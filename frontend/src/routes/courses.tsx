import { t } from '@lingui/core/macro';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { CoursesPage } from '../components/courses/CoursesPage';
import { Footer } from '../components/Footer';
import { ModuleGuard } from '../components/ModuleGuard';

export function Component() {
	return (
		<>
			<title>{t`Fulmio - Kurse`}</title>
			<AuthGuard>
				<ModuleGuard module="courses">
					<AuthNavbar />
					<div className="min-h-screen bg-gradient-to-br from-emerald-50 via-sky-50 to-purple-100 dark:from-gray-900 dark:via-gray-900 dark:to-slate-900 transition-colors duration-200">
						<div className="container mx-auto px-4 py-10">
							<CoursesPage />
						</div>
					</div>
					<Footer />
				</ModuleGuard>
			</AuthGuard>
		</>
	);
}
