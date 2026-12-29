import { authService } from '$lib/authService';
import { LANGUAGES, SOURCE_LANGUAGE } from '$lib/i18n/languages';
import { language } from '$lib/i18n/language';
import { switchLanguage } from '$lib/i18n/switchLanguage';
import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { FIELD_NAMES, LEGAL_DATE, LEGAL_PAGES, missingIn, operator, type OperatorField } from '$lib/legal/operator';
import { PageLink } from '../ui/PageLink';
import s from './legal.module.css';

/** Frame of the three legal pages. Open to everybody, also without an account. */
export function LegalPage({ href, title, children }: { href: string; title: string; children: ReactNode }) {
	const missing = missingIn(operator);
	return (
		<main className={s.page}>
			<div className={s.text}>
				{missing.length > 0 && (
					<div className={s.draft} role="note">
						<p>
							<strong style={{ color: 'inherit' }}>{t`Entwurf, gilt noch nicht.`}</strong> {t`Es fehlt: ${missing.join(', ')}. Solange das so ist, führt in der App kein Link hierher.`}
						</p>
					</div>
				)}
				<h1>{title}</h1>
				{language !== SOURCE_LANGUAGE && (
					<p>
						{t`Das ist eine Übersetzung. Weicht sie von der deutschen Fassung ab, gilt die deutsche.`}{' '}
						{/* The stores link here, and without an account every page starts in English. With one, the settings are the place. */}
						{!authService.getToken() && (
							<button type="button" lang={SOURCE_LANGUAGE} className={s.original} onClick={() => switchLanguage(SOURCE_LANGUAGE)}>
								{LANGUAGES[SOURCE_LANGUAGE].name}
							</button>
						)}
					</p>
				)}
				{children}
				<p className={s.date}>{t`Stand: ${LEGAL_DATE}`}</p>
				<nav className={s.others} aria-label={t`Rechtliches`}>
					<PageLink href="/">{t`Zur App`}</PageLink>
					{LEGAL_PAGES.filter((page) => page.href !== href).map((page) => (
						<PageLink key={page.href} href={page.href}>
							{page.label}
						</PageLink>
					))}
				</nav>
			</div>
		</main>
	);
}

/** Something only the operator knows, or a mark where it is missing */
export function Fill({ of }: { of: OperatorField }) {
	return operator[of] || <span className={s.gap}>{`[${FIELD_NAMES[of]}]`}</span>;
}

export function Address() {
	return (
		<address>
			<Fill of="name" />
			<br />
			<Fill of="street" />
			<br />
			<Fill of="city" />
		</address>
	);
}
