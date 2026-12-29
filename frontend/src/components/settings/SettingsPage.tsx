import { t } from '@lingui/core/macro';
import { startTransition, useActionState, useOptimistic, type ReactNode } from 'react';
import { authService, type User } from '$lib/authService';
import { language, locale, mayChooseLanguage } from '$lib/i18n/language';
import { LANGUAGES, type Language } from '$lib/i18n/languages';
import { switchLanguage } from '$lib/i18n/switchLanguage';
import { failureOf } from '$lib/react/errors';
import { useStore } from '$lib/react/useStore';
import { theme as themeStore } from '$lib/stores/theme';
import { NavIcon } from '../navbar/NavIcon';
import { changeTheme, THEMES } from '../navbar/themes';
import s from './SettingsPage.module.css';

export function SettingsPage({ user }: { user: User | null }) {
	return (
		<main className={s.page}>
			<header className={s.head}>
				<h1>{t`Einstellungen`}</h1>
				<p>{t`Sie gehören zu deinem Konto und gelten auf allen deinen Geräten.`}</p>
			</header>
			<div className={s.sections}>
				{mayChooseLanguage(user?.is_admin) && <LanguageChoice />}
				<ThemeChoice />
			</div>
		</main>
	);
}

interface OptionProps {
	group: string;
	checked: boolean;
	onChoose: () => void;
	disabled?: boolean;
	children: ReactNode;
}

function Option({ group, checked, onChoose, disabled, children }: OptionProps) {
	return (
		<label className={s.option}>
			<input type="radio" name={group} checked={checked} disabled={disabled} onChange={onChoose} />
			{children}
		</label>
	);
}

interface Choice {
	/** Saved, though it may only show after a running call */
	chosen: Language;
	note: string | null;
	problem: string | null;
}

/** Names of the languages in the one on screen: "Englisch" below "English" */
const NAMES = new Intl.DisplayNames(locale, { type: 'language' });

function LanguageChoice() {
	const [{ chosen, note, problem }, save, saving] = useActionState<Choice, Language>(
		async (last, next) => {
			const failed = await failureOf(() => authService.updateLanguage(next), t`Die Sprache ließ sich nicht speichern. Bitte versuch es noch einmal.`);
			if (failed) return { ...last, problem: failed };
			const when = switchLanguage(next);
			if (when === 'failed') return { chosen: next, note: t`Gespeichert. Dieser Browser merkt sich aber nichts, deshalb bleibt es hier bei der alten Sprache.`, problem: null };
			return { chosen: next, note: when === 'waiting' ? t`Fulmio wechselt die Sprache, sobald dein Gespräch zu Ende ist.` : null, problem: null };
		},
		{ chosen: language, note: null, problem: null }
	);
	const [shown, show] = useOptimistic(chosen);

	function choose(next: Language) {
		startTransition(() => {
			show(next);
			save(next);
		});
	}

	return (
		<fieldset className={s.section}>
			<legend>{t`Sprache`}</legend>
			<div className={s.card}>
				{(Object.keys(LANGUAGES) as Language[]).map((code) => (
					<Option key={code} group="language" checked={shown === code} disabled={saving} onChoose={() => choose(code)}>
						<span lang={code} className={s.name}>
							{LANGUAGES[code].name}
						</span>
						{code !== language && <span className={s.also}>{NAMES.of(code)}</span>}
					</Option>
				))}
			</div>
			<p className={s.note}>{t`Fulmio lädt danach einmal neu.`}</p>
			<div role="status">{note && <p className={s.note}>{note}</p>}</div>
			{problem && (
				<p className={s.problem} role="alert">
					{problem}
				</p>
			)}
		</fieldset>
	);
}

function ThemeChoice() {
	const theme = useStore(themeStore);
	return (
		<fieldset className={s.section}>
			<legend>{t`Design`}</legend>
			<div className={s.card}>
				{THEMES.map(({ value, label, icon }) => (
					<Option key={value} group="theme" checked={theme === value} onChoose={() => changeTheme(value)}>
						<NavIcon name={icon} className="h-5 w-5" />
						<span className={s.name}>{label}</span>
						{value === 'system' && <span className={s.also}>{t`Wie dein Gerät`}</span>}
					</Option>
				))}
			</div>
			<p className={s.note}>{t`Wetter, Dashboard und Modulauswahl bleiben immer dunkel.`}</p>
		</fieldset>
	);
}
