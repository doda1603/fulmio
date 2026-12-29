import { warningTitle } from '$lib/weather/warningText';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { WeatherNow } from '$lib/dashboardWeather';
import { clockTime } from '$lib/i18n/format';
import { locale } from '$lib/i18n/language';
import { getMoonPhase } from '$lib/weather/astronomy';
import type { OfficialWeatherWarning } from '$lib/weather/officialWarnings';
import type { CelestialPosition, SkyScene } from '$lib/weather/skyScene';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { SkyStage } from '../weather/SkyStage';
import { WeatherIcon } from '../weather/WeatherIcon';
import { CountUp } from './CountUp';
import css from './DashboardHero.module.css';
import { HourlyCurve } from './HourlyCurve';

/** Weather of a place at this moment. */
export interface PlaceWeather extends WeatherNow {
	place: string;
	timeZone: string;
}

/** Why there is no weather to show. `off`: the module is not switched on. */
export type WeatherGap = 'off' | 'loading' | 'failed' | 'no-place';

interface Props {
	greeting: string;
	username?: string;
	now: Date;
	scene: SkyScene;
	/** Sun or moon at the time of the scene */
	celestial: CelestialPosition;
	weather: PlaceWeather | null;
	gap: WeatherGap;
	warnings: OfficialWeatherWarning[];
	onRetry: () => void;
}

const OUTLOOK = { wet: css.outlookWet, maybe: css.outlookMaybe, dry: css.outlookDry };

export function DashboardHero({ greeting, username, now, scene, celestial, weather, gap, warnings, onRetry }: Props) {
	const phase = getMoonPhase(now);
	const title = username ? `${greeting}, ${username}` : greeting;

	return (
		<section className={`${css.hero} relative isolate overflow-hidden`}>
			{/* The sky matching the weather, muted behind neon and grid */}
			<div className={css.sky} aria-hidden="true">
				<SkyStage scene={scene} celestial={celestial} moon={{ illumination: phase.illumination, waxing: phase.isWaxing }} />
			</div>
			<div className={css.veil} aria-hidden="true" />
			<div className={css.floor} aria-hidden="true" />

			<div className="relative z-[1] flex flex-col gap-4 p-4 sm:gap-5 sm:p-7 lg:p-8 2xl:p-10">
				<div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
					<div className="min-w-0 max-w-full">
						<p className={css.kicker}>
							<span className={css.prompt}>&gt;</span> fulmio://sys/dashboard
							<span className={css.caret} aria-hidden="true" />
						</p>
						<h1 className={css.title}>
							<span className={css.titleText}>{title}</span>
							<span className={`${css.titleGhost} ${css.titleA}`} aria-hidden="true">
								{title}
							</span>
							<span className={`${css.titleGhost} ${css.titleB}`} aria-hidden="true">
								{title}
							</span>
						</h1>
						<p className={css.statusline}>
							<span>{now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
							<span aria-hidden="true">·</span>
							<span className="tabular-nums">{clockTime(now)}</span>
						</p>

						{weather?.outlook && (
							<p className={`${css.outlook} ${OUTLOOK[weather.outlook.tone]}`}>
								<Icon name={weather.outlook.icon} duotone className="h-5 w-5 shrink-0" />
								<span>{weather.outlook.text}</span>
							</p>
						)}
					</div>

					{weather && <Now weather={weather} />}
				</div>

				{!weather && <Gap gap={gap} onRetry={onRetry} />}

				{warnings.length > 0 && (
					<PageLink href="/weather" className={`${css.warn} relative z-10`}>
						<Icon name="warning" className="h-5 w-5 shrink-0" />
						<span className="min-w-0 truncate">{warningTitle(warnings[0])}</span>
						{warnings.length > 1 && <span className={css.warnCount}>+{warnings.length - 1}</span>}
					</PageLink>
				)}

				{weather && (
					<div className={css.hours}>
						<HourlyCurve points={weather.points} timeZone={weather.timeZone} />
					</div>
				)}
			</div>
		</section>
	);
}

function Now({ weather: { place, conditions, temperature, feelsLike, sunHours } }: { weather: PlaceWeather }) {
	const felt = Math.round(feelsLike);
	const sun = sunHours?.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	return (
		<div className="flex min-w-0 flex-col gap-2 lg:items-end">
			<PageLink href="/weather" className={`${css.weather} group`} aria-label={t`Wetter in ${place} öffnen`}>
				<WeatherIcon
					surface="sky"
					icon={conditions.icon}
					eager
					className="h-14 w-14 shrink-0 transition-transform duration-500 ease-out group-hover:scale-110 sm:h-20 sm:w-20 lg:h-24 lg:w-24"
				/>
				<div className="min-w-0">
					<p className={css.temp}>
						<CountUp value={temperature} />°
					</p>
					<p className={css.loc}>
						<Icon name="map-pin" className="h-3.5 w-3.5 shrink-0" />
						<span className="truncate">{place}</span>
					</p>
				</div>
			</PageLink>
			<p className={css.metrics}>
				<span className={`${css.metricStrong} first-letter:uppercase`}>{conditions.description}</span>
				<span>
					<Trans>
						Gefühlt <b>{felt}°</b>
					</Trans>
				</span>
				{sun !== undefined && (
					<span>
						<Trans>
							Sonne heute <b>{sun} h</b>
						</Trans>
					</span>
				)}
			</p>
		</div>
	);
}

function Gap({ gap, onRetry }: { gap: WeatherGap; onRetry: () => void }) {
	switch (gap) {
		case 'off':
			return null;
		case 'loading':
			return <div className={`${css.skeleton} h-40`} aria-hidden="true" />;
		case 'failed':
			return (
				<div className={css.weatherError} role="status">
					<span>{t`Wetter konnte nicht geladen werden.`}</span>
					<button type="button" className="cy-btn cy-btn-sm" onClick={onRetry}>
						{t`Erneut versuchen`}
					</button>
				</div>
			);
		case 'no-place':
			return (
				<PageLink href="/weather" className="cy-btn w-fit">
					{t`Ort fürs Wetter festlegen`}
					<Icon name="arrow-right" className="h-4 w-4" />
				</PageLink>
			);
	}
}
