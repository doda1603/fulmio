import { t } from '@lingui/core/macro';
import { language } from '$lib/i18n/language';
import { LANGUAGES, type Language } from '$lib/i18n/languages';

/**
 * Language before signing in. Everybody starts in English, so the others stand there by name instead of
 * in a list: somebody who reads no English has to find theirs. `onChoose` keeps what was typed and loads
 * the page anew.
 */
export function LanguageSelect({ tone, onChoose }: { tone: 'sky' | 'page'; onChoose: (next: Language) => void }) {
	return (
		<div className="au-language inline-flex rounded-xl p-1 text-sm font-semibold" data-tone={tone} role="group" aria-label={t`Sprache`}>
			{(Object.keys(LANGUAGES) as Language[]).map((code) => (
				<button
					key={code}
					type="button"
					lang={code}
					aria-pressed={code === language}
					className="min-h-9 rounded-lg px-3 transition-colors duration-150"
					onClick={() => code !== language && onChoose(code)}
				>
					{LANGUAGES[code].name}
				</button>
			))}
		</div>
	);
}
