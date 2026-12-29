import { useEffect, useState, type ReactNode } from 'react';
import { greetingFor, timeOfDayCelestial, timeOfDayScene } from '$lib/dashboardInsights';
import { clockTime } from '$lib/i18n/format';
import { locale } from '$lib/i18n/language';
import { getMoonPhase } from '$lib/weather/astronomy';
import { SkyStage } from '../weather/SkyStage';
import { AuthAbout } from './AuthAbout';

/**
 * Same sky as the dashboard hero without weather: it follows the clock.
 * `pitch` is one or two sentences about the app, only on wide screens. `children` stand at the top right.
 */
export function AuthSky({ pitch, children }: { pitch: string; children?: ReactNode }) {
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const timer = setInterval(() => setNow(new Date()), 30_000);
		return () => clearInterval(timer);
	}, []);

	const phase = getMoonPhase(now);

	return (
		<section className="au-sky relative isolate flex flex-col overflow-hidden bg-slate-900 text-white md:flex-1" aria-label="Fulmio">
			<SkyStage scene={timeOfDayScene(now)} celestial={timeOfDayCelestial(now)} moon={{ illumination: phase.illumination, waxing: phase.isWaxing }} variant="panel" />
			<div className="au-sky-shade pointer-events-none absolute inset-0" aria-hidden="true" />

			<div className="relative flex flex-1 flex-col px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-12 md:p-10 lg:p-12">
				<div className="flex items-center gap-2.5">
					<img src="/icon-192.png" alt="" width="36" height="36" className="h-9 w-9 rounded-[10px] ring-1 ring-white/25" />
					<span className="au-display text-[19px] leading-none">Fulmio</span>
					{children && <div className="ml-auto">{children}</div>}
				</div>

				<div className="mt-auto pt-8">
					<p className="m-0 text-sm font-medium text-white/85">
						<span>{now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span> <span aria-hidden="true">·</span>{' '}
						<span className="tabular-nums">{clockTime(now)}</span>
					</p>
					<p className="au-display au-greeting m-0 mt-1">{greetingFor(now.getHours())}.</p>

					<div className="hidden md:block">
						<p className="m-0 mt-5 max-w-[30rem] text-[17px] leading-relaxed text-white/90">{pitch}</p>
						<div className="mt-8 max-w-[30rem] border-t border-white/15 pt-8">
							<AuthAbout tone="sky" />
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
