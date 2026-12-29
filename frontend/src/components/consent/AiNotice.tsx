import { t } from '@lingui/core/macro';
import { AI_NOTICES, type AiService } from '$lib/aiConsent';
import s from './AiNotice.module.css';

/** What goes to which AI and what happens with it. The same words wherever somebody is asked or looks it up. */
export function AiNotice({ service, intro = true }: { service: AiService; intro?: boolean }) {
	const notice = AI_NOTICES[service];
	return (
		<div className={s.notice}>
			{intro && <p>{notice.intro}</p>}
			<section>
				<h3>{t`Das geht hinaus`}</h3>
				<ul>
					{notice.sends.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</section>
			<section>
				<h3>{t`An wen`}</h3>
				<p>{notice.to}</p>
			</section>
			<section>
				<h3>{t`Was damit passiert`}</h3>
				<p>{notice.then}</p>
			</section>
			<section>
				<h3>{t`Ohne deine Zustimmung`}</h3>
				<p>{notice.without}</p>
			</section>
		</div>
	);
}
