import { t } from '@lingui/core/macro';
import { DarkSurface } from '$lib/weather/surface';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { ModuleGuard } from '../components/ModuleGuard';
import { PwaInstallBanner } from '../components/weather/PwaInstallBanner';
import { WeatherApp } from '../components/WeatherApp';

export function Component() {
	return (
		<>
			<title>{t`Fulmio - Wetter`}</title>
			<AuthGuard>
				<ModuleGuard module="weather">
					<AuthNavbar />

					{/* A world of its own, always dark: the colors come from the landscape (--wx-*), not from the
					    app theme. The sky runs behind the top navigation (48 or 56 px plus margin). */}
					<DarkSurface value={true}>
						<div data-weather-page className="wx-page dark font-weather relative isolate min-h-screen overflow-clip -mt-[49px] md:-mt-[57px]">
							<div className="container mx-auto px-4 pt-[57px] pb-8 md:pt-[72px]">
								<PwaInstallBanner />
								<WeatherApp />
							</div>
						</div>
					</DarkSurface>

					<Footer />
				</ModuleGuard>
			</AuthGuard>
		</>
	);
}
