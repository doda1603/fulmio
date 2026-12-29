import { PageLink } from '../ui/PageLink';
import s from './legal.module.css';

/** Repository of this installation, for the license: whoever uses a changed version may ask for its source. */
const SOURCE = import.meta.env.VITE_SOURCE_URL;

const FONTS = [
	['Outfit', '/fonts/outfit-LICENSE.txt'],
	['Mona Sans', '/fonts/mona-sans-LICENSE.txt'],
	['Bodoni Moda', '/fonts/bodoni-moda-LICENSE.txt'],
	['Manrope', '/fonts/manrope-LICENSE.txt']
] as const;

/** Who gave what, and under which terms. Whoever adds a source of data adds it here, next to the entry in Privacy.tsx. */
const DATA = [
	['Open-Meteo', 'https://open-meteo.com', 'Vorhersage, Ensembles, Klima und Meer, CC BY 4.0'],
	['Deutscher Wetterdienst', 'https://www.dwd.de', 'Radar, Warnungen, Gewitterzellen, Pollen und Messwerte (über Bright Sky)'],
	['EUMETSAT', 'https://www.eumetsat.int', 'Satellitenbilder der Wolken'],
	['MeteoAlarm', 'https://meteoalarm.org', 'Warnungen außerhalb Deutschlands'],
	['OpenStreetMap', 'https://www.openstreetmap.org/copyright', 'Karten und Ortsnamen, ODbL'],
	['CARTO', 'https://carto.com/attributions', 'Karte unter dem Regenradar'],
	['Mapzen und AWS', 'https://registry.opendata.aws/terrain-tiles/', 'Höhen für die Berge auf der Wetterseite'],
	['NOAA', 'https://www.ncei.noaa.gov/products/etopo-global-relief-model', 'Wassertiefen']
] as const;

export function Licenses() {
	return (
		<main className={s.page}>
			<div className={s.text}>
				<h1>Open Source</h1>
				<p>
					Fulmio ist freie Software unter der GNU Affero General Public License, Version 3 oder später. Du darfst sie benutzen, ansehen, ändern und weitergeben, solange andere dieselben Rechte behalten. Es gibt keine Gewährleistung.
				</p>
				{SOURCE && (
					<p>
						<a href={SOURCE}>Quellcode dieser Fassung</a>
					</p>
				)}

				<h2>Bausteine</h2>
				<p>
					Fulmio baut auf der Arbeit vieler anderer auf. <a href="/licenses.txt" target="_blank">Alle Pakete mit ihren Lizenzen</a> stehen in einer eigenen Datei, dazu kommen <a href="/licenses/workbox.txt" target="_blank">Workbox</a> (MIT) und die Symbole von{' '}
					<a href="/licenses/phosphor.txt" target="_blank">Phosphor</a> (MIT).
				</p>

				<h2>Schriften</h2>
				<p>Alle unter der SIL Open Font License 1.1:</p>
				<ul>
					{FONTS.map(([name, href]) => (
						<li key={name}>
							<a href={href} target="_blank">
								{name}
							</a>
						</li>
					))}
				</ul>

				<h2>Daten</h2>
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
				<nav className={s.others} aria-label="Weiter">
					<PageLink href="/">Zur App</PageLink>
				</nav>
			</div>
		</main>
	);
}
