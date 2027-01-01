import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { WEB_ORIGIN } from '$lib/addresses';
import { androidApp, type AndroidApp } from '$lib/appDownload';
import { installPlatform } from '$lib/authForm';
import { locale } from '$lib/i18n/language';
import { qrPath } from '$lib/qrPath';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import s from './AndroidPage.module.css';

const SHOWN_ADDRESS = `${new URL(WEB_ORIGIN).host}/android`;

const megabytes = (bytes: number) => (bytes / 1e6).toLocaleString(locale, { maximumFractionDigits: 1 });

/** Where people get the app for Android without a store. Written for somebody who has never done such a thing. */
export function AndroidPage() {
	const { data: app, pending, error } = useLoaded('android', androidApp);
	const platform = installPlatform(navigator.userAgent, navigator.maxTouchPoints);

	return (
		<main className={s.page}>
			<div className={s.column}>
				<header className={s.head}>
					<img src="/icon-192.png" alt="" width="88" height="88" className={s.logo} />
					<h1>{t`Fulmio für Android`}</h1>
					<p>{t`Direkt von uns, ohne Play Store. Danach hält es sich von selbst aktuell.`}</p>
				</header>

				{app ? (
					<Get app={app} platform={platform} />
				) : (
					<p role="status" className={s.note}>
						{pending ? t`Einen Moment …` : error ? t`Die App ist gerade nicht zu erreichen. Versuch es in ein paar Minuten noch einmal.` : t`Hier gibt es die App für Android noch nicht. Im Browser kannst du Fulmio trotzdem benutzen.`}
					</p>
				)}

				{app && platform !== 'ios' && <Steps />}

				<section aria-labelledby="questions">
					<h2 id="questions">{t`Gut zu wissen`}</h2>
					<Question title={t`Warum warnt mein Handy?`}>
						<Trans>
							Android warnt bei jeder App, die nicht aus dem Play Store kommt. Das heißt nicht, dass etwas nicht stimmt. Wichtig ist nur, dass du Fulmio von dieser Seite lädst: <strong>{SHOWN_ADDRESS}</strong>
						</Trans>
					</Question>
					<Question title={t`Wie bekomme ich neue Versionen?`}>{t`Von selbst. Beim ersten Mal fragt Fulmio, ob es sich aktualisieren darf, das erlaubst du einmal. Danach passiert es, während du Fulmio gerade nicht benutzt. Bis Android 11 bestätigst du jede neue Version mit einem Tipp.`}</Question>
					<Question title={t`Ich habe Fulmio schon aus dem Browser installiert`}>{t`Melde dich in der neuen App mit demselben Namen an, dann ist alles wieder da. Meldungen schaltest du dort einmal neu ein. Das alte Symbol kannst du danach entfernen.`}</Question>
					<Question title={t`Geht es auch ohne Installieren?`}>
						<Trans>
							Ja. <PageLink href="/">Öffne Fulmio einfach im Browser</PageLink>, dort findest du dieselben Module. In der App laufen Gespräche auch bei ausgeschaltetem Bildschirm weiter.
						</Trans>
					</Question>
				</section>
			</div>
		</main>
	);
}

function Get({ app, platform }: { app: AndroidApp; platform: ReturnType<typeof installPlatform> }) {
	if (platform === 'ios') return <p className={s.note}>{t`Diese App ist für Handys mit Android. Auf iPhone und iPad benutzt du Fulmio im Browser.`}</p>;
	const facts = t`Version ${app.version} · ${megabytes(app.size)} MB · ab Android 10`;
	if (platform === 'android') {
		return (
			<div className={s.get}>
				<a href={app.url} className={s.button}>
					<Icon name="download-simple" className="h-6 w-6" />
					{t`Fulmio herunterladen`}
				</a>
				<p>{facts}</p>
			</div>
		);
	}
	const { path, size } = qrPath(`${WEB_ORIGIN}/android`);
	return (
		<div className={s.scan}>
			{/* Always dark on white, a scanner cannot read it the other way round */}
			<svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t`QR-Code für diese Seite`} shapeRendering="crispEdges">
				<path d={path} fill="#0c1033" />
			</svg>
			<div>
				<h2>{t`Mit dem Handy weitermachen`}</h2>
				<p>
					<Trans>
						Halte die Kamera deines Android-Handys auf den Code, oder öffne dort <strong>{SHOWN_ADDRESS}</strong>
					</Trans>
				</p>
				<p className={s.small}>
					{facts} · <a href={app.url}>{t`Datei hier laden`}</a>
				</p>
			</div>
		</div>
	);
}

function Steps() {
	return (
		<section aria-labelledby="steps">
			<h2 id="steps">{t`So geht es, in einer Minute`}</h2>
			<ol className={s.steps}>
				<li>
					<h3>{t`Herunterladen`}</h3>
					<p>{t`Tippe auf den gelben Knopf. Fragt der Browser nach, wähle „Trotzdem herunterladen“.`}</p>
				</li>
				<li>
					<h3>{t`Öffnen`}</h3>
					<p>{t`Tippe auf „Öffnen“, sobald die Datei da ist. Sie liegt auch in den Benachrichtigungen und unter „Downloads“.`}</p>
				</li>
				<li>
					<h3>{t`Einmal erlauben`}</h3>
					<p>{t`Dein Handy kennt uns noch nicht. Tippe auf „Einstellungen“, schalte den Schalter ein und geh zurück.`}</p>
					<div aria-hidden="true" className={s.switch}>
						{t`Dieser Quelle vertrauen`}
						<span />
					</div>
				</li>
				<li>
					<h3>{t`Installieren`}</h3>
					<p>{t`Tippe auf „Installieren“. Fragt Google, ob es die App prüfen soll, tippe auf „App scannen“. Danach auf „Öffnen“, fertig.`}</p>
				</li>
			</ol>
		</section>
	);
}

function Question({ title, children }: { title: string; children: ReactNode }) {
	return (
		<details className={s.question}>
			<summary>
				{title}
				<Icon name="caret-down" className="h-4 w-4" />
			</summary>
			<p>{children}</p>
		</details>
	);
}
