import { t } from '@lingui/core/macro';
import { language, mayChooseLanguage } from '$lib/i18n/language';
import { LANGUAGES, type Language } from '$lib/i18n/languages';
import { Icon } from '../ui/Icon';

/** Language before signing in. `onChoose` keeps what was typed and loads the page anew. */
export function LanguageSelect({ tone, onChoose }: { tone: 'sky' | 'page'; onChoose: (next: Language) => void }) {
	if (!mayChooseLanguage()) return null;
	return (
		<div className="au-language relative inline-flex items-center rounded-xl text-sm font-semibold" data-tone={tone}>
			<Icon name="globe-simple" className="pointer-events-none absolute left-3 h-[18px] w-[18px]" />
			{/* The list of the system, on a phone it is easier to hit than one of our own */}
			<select
				className="min-h-10 cursor-pointer appearance-none rounded-xl bg-transparent py-1 pr-8 pl-9 text-base sm:text-sm"
				aria-label={t`Sprache`}
				defaultValue={language}
				onChange={(event) => onChoose(event.target.value as Language)}
			>
				{Object.entries(LANGUAGES).map(([code, { name }]) => (
					<option key={code} value={code} lang={code}>
						{name}
					</option>
				))}
			</select>
			<Icon name="caret-down" className="pointer-events-none absolute right-3 h-3.5 w-3.5" />
		</div>
	);
}
