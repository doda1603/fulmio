import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { PageLink } from '../ui/PageLink';
import s from './legal.module.css';

/** Repository of this installation, for the license: whoever uses a changed version may ask for its source. */
const SOURCE = import.meta.env.VITE_SOURCE_URL;

/* eslint-disable lingui/no-unlocalized-strings -- names, the same in every language */
const FONTS = [
	['Outfit', '/fonts/outfit-LICENSE.txt'],
	['Mona Sans', '/fonts/mona-sans-LICENSE.txt'],
	['Bodoni Moda', '/fonts/bodoni-moda-LICENSE.txt'],
	['Manrope', '/fonts/manrope-LICENSE.txt']
] as const;

/** Who gave what, and under which terms. Whoever adds a source of data adds it here, next to the entry in Privacy.tsx. */
const DATA = [
	['Open-Meteo', 'https://open-meteo.com', t`Vorhersage, Ensembles, Klima und Meer, CC BY 4.0`],
	['Deutscher Wetterdienst', 'https://www.dwd.de', t`Radar, Warnungen, Gewitterzellen, Pollen und Messwerte (über Bright Sky)`],
	['EUMETSAT', 'https://www.eumetsat.int', t`Satellitenbilder der Wolken`],
	['MeteoAlarm', 'https://meteoalarm.org', t`Warnungen außerhalb Deutschlands`],
	['OpenStreetMap', 'https://www.openstreetmap.org/copyright', t`Karten und Namen der Regionen für Warnungen im Ausland, ODbL`],
	['GeoNames', 'https://www.geonames.org', t`Name zu deinem Standort, CC BY 4.0, Auswahl daraus`],
	['CARTO', 'https://carto.com/attributions', t`Karte unter dem Regenradar`],
	[t`Mapzen und AWS`, 'https://registry.opendata.aws/terrain-tiles/', t`Höhen für die Berge auf der Wetterseite`],
	['NOAA', 'https://www.ncei.noaa.gov/products/etopo-global-relief-model', t`Wassertiefen`]
] as const;
/* eslint-enable lingui/no-unlocalized-strings */

export function Licenses() {
	return (
		<main className={s.page}>
			<div className={s.text}>
				<h1>Open Source</h1>
				<p>{t`Fulmio ist freie Software unter der GNU Affero General Public License, Version 3 oder später. Du darfst sie benutzen, ansehen, ändern und weitergeben, solange andere dieselben Rechte behalten. Es gibt keine Gewährleistung.`}</p>
				{SOURCE && (
					<p>
						<a href={SOURCE}>{t`Quellcode dieser Fassung`}</a>
					</p>
				)}

				<h2>{t`Bausteine`}</h2>
				<p>
					<Trans>
						Fulmio baut auf der Arbeit vieler anderer auf. <a href="/licenses.txt" target="_blank">Alle Pakete mit ihren Lizenzen</a> stehen in einer eigenen Datei, dazu kommen <a href="/licenses/workbox.txt" target="_blank">Workbox</a> (MIT) und die Symbole von{' '}
						<a href="/licenses/phosphor.txt" target="_blank">Phosphor</a> (MIT).
					</Trans>
				</p>
				<p>
					<Trans>
						In den Apps für iOS und Android stecken außerdem <a href="/licenses/apps.txt" target="_blank">diese Pakete</a>, darunter Capacitor (MIT) und AndroidX (Apache 2.0). Nicht quelloffen sind darin nur die Google-Play-Dienste in der Android-App, ohne die dort keine Meldungen ankommen.
					</Trans>
				</p>

				<h2>{t`Schriften`}</h2>
				<p>{t`Alle unter der SIL Open Font License 1.1:`}</p>
				<ul>
					{FONTS.map(([name, href]) => (
						<li key={name}>
							<a href={href} target="_blank">
								{name}
							</a>
						</li>
					))}
				</ul>

				<h2>{t`Daten`}</h2>
				<ul>
					{DATA.map(([name, href, what]) => (
						<li key={name}>
							<a href={href} target="_blank" rel="noopener noreferrer">
								{name}
							</a>
							{`: ${what}`}
						</li>
					))}
				</ul>
				<nav className={s.others} aria-label={t`Weiter`}>
					<PageLink href="/">{t`Zur App`}</PageLink>
				</nav>
			</div>
		</main>
	);
}
