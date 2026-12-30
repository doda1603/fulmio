import { t } from '@lingui/core/macro';
import { LegalLinks } from '../legal/LegalLinks';
import { Icon } from '../ui/Icon';

const PROMISES = [t`Keine Werbung`, t`Kein Tracking`, t`Keine E-Mail nötig`, t`Kostenlos`];
const link = 'inline-flex items-center gap-1.5 rounded-md underline-offset-4 hover:underline hover:text-(--au-ink)';

/** Who is behind it, below the form. On wide screens the promises already stand on the left. */
export function AuthAbout() {
	return (
		<div className="flex flex-col gap-6 md:gap-3 md:text-center">
			<ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-2 p-0 text-sm font-medium text-(--au-ink-2) md:hidden">
				{PROMISES.map((promise) => (
					<li key={promise} className="flex items-center gap-1.5">
						<Icon name="check" className="h-4 w-4 text-(--au-ok)" />
						{promise}
					</li>
				))}
			</ul>

			<figure className="m-0 border-l-2 border-(--au-line-2) pl-4 md:border-0 md:pl-0">
				<blockquote className="m-0 text-[15px] leading-relaxed text-(--au-ink-2) md:text-sm md:leading-normal md:text-balance md:text-(--au-ink-3)">
					{t`Ich habe diese App gebaut, weil ich keine Lust mehr hatte auf zig Abos und unzählige Apps, die meine Daten sammeln und verkaufen. Gern stelle ich sie für alle zur Verfügung.`}
				</blockquote>
			</figure>

			<p className="m-0 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-(--au-ink-3) md:justify-center">
				<a href="mailto:doda1603@fulmio.de" className={link}>
					<Icon name="envelope-simple" className="h-4 w-4" />
					doda1603@fulmio.de
				</a>
				<a href="https://github.com/doda1603/fulmio" target="_blank" rel="noopener noreferrer" className={link}>
					<Icon name="github-logo" className="h-4 w-4" />
					GitHub
				</a>
			</p>
			<LegalLinks className="!justify-start text-sm text-(--au-ink-3) md:!justify-center" link={link} />
		</div>
	);
}
