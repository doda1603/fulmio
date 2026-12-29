import { t } from '@lingui/core/macro';
import { useActionState } from 'react';
import { AI_NOTICES, giveConsent, loadConsents, withdrawConsent, type AiService, type Consent } from '$lib/aiConsent';
import type { User } from '$lib/authService';
import { locale } from '$lib/i18n/language';
import type { IconName } from '$lib/icons/glyphs';
import { mayUse } from '$lib/moduleAccess';
import { failureOf } from '$lib/react/errors';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { AiNotice } from '../consent/AiNotice';
import { Icon } from '../ui/Icon';
import s from './AiConsentPage.module.css';

const SERVICES: { service: AiService; icon: IconName }[] = [{ service: 'crew', icon: 'robot' }];

const DAY = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' });

/** What goes to an AI of another company, and the place to say yes or no to each. */
export function AiConsentPage({ user }: { user: User | null }) {
	const { data, error } = useLoaded(user?.id ?? '', async () => (user ? loadConsents() : null));
	// Somebody who has lost a module still has to be able to take back what they said
	const shown = SERVICES.filter(({ service }) => mayUse(user, service) || data?.some((c) => c.service === service));
	return (
		<main className={s.page}>
			<header className={s.head}>
				<h1>{t`KI und deine Daten`}</h1>
				<p>{t`Nur die Agenten in Crew sind Sprachmodelle anderer Firmen. Dorthin geht von dir nur etwas, wenn du hier oder beim ersten Mal zustimmst. Du kannst es jederzeit zurücknehmen.`}</p>
			</header>
			{error && (
				<p className={s.problem} role="alert">
					{error}
				</p>
			)}
			{!data && !error && (
				<p className={s.head} role="status">
					{t`Wird geladen…`}
				</p>
			)}
			<div className={s.list}>
				{data && shown.map(({ service, icon }) => <Service key={service} service={service} icon={icon} start={data.find((c) => c.service === service) ?? null} />)}
				{data && shown.length === 0 && <p>{t`Du nutzt Crew gerade nicht. Von dir geht nichts an eine KI.`}</p>}
			</div>
		</main>
	);
}

interface Decision {
	given: Consent | null;
	problem: string | null;
}

function Service({ service, icon, start }: { service: AiService; icon: IconName; start: Consent | null }) {
	const [{ given, problem }, decide, busy] = useActionState<Decision>(
		async (last) => {
			let next: Consent[] = [];
			const failed = await failureOf(async () => {
				next = await (last.given ? withdrawConsent(service) : giveConsent(service));
			}, t`Das hat nicht geklappt. Bitte noch einmal.`);
			return failed ? { ...last, problem: failed } : { given: next.find((c) => c.service === service) ?? null, problem: null };
		},
		{ given: start, problem: null }
	);
	const { title } = AI_NOTICES[service];
	return (
		<section className={s.card} aria-label={title}>
			<header className={s.title}>
				<span className={s.icon} aria-hidden="true">
					<Icon name={icon} duotone className="h-5 w-5" />
				</span>
				<div className="min-w-0 flex-1">
					<h2>{title}</h2>
					<p role="status">{given ? t`Zugestimmt am ${DAY.format(new Date(given.given_at))}` : t`Nicht zugestimmt, es geht nichts von dir hinaus`}</p>
				</div>
			</header>
			<AiNotice service={service} />
			{given && <p className={s.note}>{t`Nach dem Zurücknehmen geht nichts Neues mehr hinaus. Was schon dort war, lässt sich nicht zurückholen.`}</p>}
			{problem && (
				<p className={s.problem} role="alert">
					{problem}
				</p>
			)}
			<form onSubmit={submitTo(decide)}>
				<button type="submit" className={s.button} data-calm={!!given || undefined} disabled={busy}>
					{given ? t`Zustimmung zurücknehmen` : t`Zustimmen`}
				</button>
			</form>
		</section>
	);
}
