import { t } from '@lingui/core/macro';
import { LegalLinks } from '../legal/LegalLinks';
import { Icon } from '../ui/Icon';

const PROMISES = [t`Keine Werbung`, t`Kein Tracking`, t`Keine E-Mail nötig`, t`Kostenlos`];

/** `tone` sky: white on the sky panel (desktop), page: ink below the form (phone) */
export function AuthAbout({ tone }: { tone: 'sky' | 'page' }) {
	const onSky = tone === 'sky';
	const link = `inline-flex items-center gap-1.5 rounded-md underline-offset-4 hover:underline ${onSky ? 'hover:text-white' : 'hover:text-(--au-ink)'}`;

	return (
		<div className="flex flex-col gap-6">
			<ul className={`m-0 flex list-none flex-wrap gap-x-4 gap-y-2 p-0 text-sm font-medium ${onSky ? 'text-white/90' : 'text-(--au-ink-2)'}`}>
				{PROMISES.map((promise) => (
					<li key={promise} className="flex items-center gap-1.5">
						<Icon name="check" className={`h-4 w-4 ${onSky ? 'text-(--au-volt)' : 'text-(--au-ok)'}`} />
						{promise}
					</li>
				))}
			</ul>

			<figure className={`m-0 border-l-2 pl-4 ${onSky ? 'border-(--au-volt)' : 'border-(--au-line-2)'}`}>
				<blockquote className={`m-0 text-[15px] leading-relaxed ${onSky ? 'text-white/85' : 'text-(--au-ink-2)'}`}>
					{t`Ich habe diese App gebaut, weil ich keine Lust mehr hatte auf zig Abos und unzählige Apps, die meine Daten sammeln und verkaufen. Gern stelle ich sie für alle zur Verfügung.`}
				</blockquote>
			</figure>

			<p className={`m-0 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm ${onSky ? 'text-white/80' : 'text-(--au-ink-3)'}`}>
				<a href="mailto:superapp93@protonmail.com" className={link}>
					<Icon name="envelope-simple" className="h-4 w-4" />
					superapp93@protonmail.com
				</a>
				<a href="https://github.com/doda1603" target="_blank" rel="noopener noreferrer" className={link}>
					<Icon name="github-logo" className="h-4 w-4" />
					GitHub
				</a>
			</p>
			<LegalLinks className={`!justify-start text-sm ${onSky ? 'text-white/80' : 'text-(--au-ink-3)'}`} link={link} />
		</div>
	);
}
