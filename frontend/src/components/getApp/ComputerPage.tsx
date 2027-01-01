import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { installPlatform } from '$lib/authForm';
import { computerOf, desktopWay, whereItIs, type DesktopWay } from '$lib/desktopInstall';
import { installPrompt, justInstalled, openInstallPrompt } from '$lib/installPrompt';
import { linkOrigin, runsAsApp } from '$lib/native/shell';
import { useStore } from '$lib/react/useStore';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { GetPage, Question } from './parts';
import s from './getApp.module.css';

/** How Fulmio gets onto a computer: the browser puts it there. Only ever shows the way for the one in hand. */
export function ComputerPage() {
	const { userAgent, maxTouchPoints } = navigator;
	const platform = installPlatform(userAgent, maxTouchPoints);
	const address = `${new URL(linkOrigin()).host}/computer`;
	const way = desktopWay(userAgent, address);

	return (
		<GetPage title={t`Fulmio für den Computer`} lead={t`Mit eigenem Fenster und eigenem Symbol, wie ein Programm. Für Windows, Mac und Linux.`}>
			{platform === 'desktop' ? (
				<Install way={way} address={address} />
			) : (
				<p className={s.note}>
					<Trans>
						Diese Seite ist für Computer. Öffne dort im Browser <strong>{address}</strong>
					</Trans>
				</p>
			)}

			<section aria-labelledby="questions">
				<h2 id="questions">{t`Gut zu wissen`}</h2>
				<Question title={t`Was habe ich davon?`}>{t`Fulmio öffnet sich mit einem Klick in einem eigenen Fenster, ohne Tabs und Adressleiste. Es kann dasselbe wie im Browser, und dein Konto und deine Daten bleiben dieselben.`}</Question>
				<Question title={t`Kommen Meldungen an?`}>{t`Ja, sobald du sie in Fulmio unter „Benachrichtigungen“ einschaltest. Hast du es mit Chrome oder Edge installiert, muss der Browser dafür laufen.`}</Question>
				<Question title={t`Wie bekomme ich die neueste Version?`}>{t`Von selbst, während du Fulmio benutzt. Du musst nie etwas herunterladen.`}</Question>
				<Question title={t`Wie entferne ich es wieder?`}>
					{removal(way, userAgent)} {t`Dein Konto bleibt dabei bestehen.`}
				</Question>
				<Question title={t`Geht es auch ohne Installieren?`}>
					<Trans>
						Ja. <PageLink href="/">Öffne Fulmio einfach im Browser</PageLink>, dort ist alles genauso da.
					</Trans>
				</Question>
				<Question title={t`Und auf dem Handy?`}>
					<Trans>
						Für Android gibt es <PageLink href="/android">eine eigene App</PageLink>. Auf iPhone und iPad benutzt du Fulmio im Browser.
					</Trans>
				</Question>
			</section>
		</GetPage>
	);
}

function removal({ kind }: DesktopWay, userAgent: string): string {
	if (kind === 'safari') return t`Öffne im Finder oben im Menü „Gehe zu“ deinen Benutzerordner und darin „Programme“. Zieh Fulmio von dort in den Papierkorb.`;
	if (computerOf(userAgent) === 'windows') return t`Klicke im Startmenü mit der rechten Maustaste auf Fulmio und wähle „Deinstallieren“.`;
	return t`Öffne Fulmio und oben in seinem Fenster das Menü mit den drei Punkten. Dort steht ein Eintrag mit „deinstallieren“.`;
}

function Install({ way, address }: { way: DesktopWay; address: string }) {
	const prompt = useStore(installPrompt);
	const installed = useStore(justInstalled) || runsAsApp();

	if (installed) {
		return (
			<p role="status" className={s.done}>
				<Icon name="check-circle" duotone className="h-6 w-6" />
				<span>
					<strong>{t`Fulmio ist installiert.`}</strong> {whereItIs(computerOf(navigator.userAgent))}
				</span>
			</p>
		);
	}
	return (
		<>
			{prompt && (
				<div className={s.offer}>
					<div>
						<button type="button" className={s.button} onClick={() => void openInstallPrompt(prompt)}>
							<Icon name="download-simple" className="h-6 w-6" />
							{t`Fulmio installieren`}
						</button>
					</div>
				</div>
			)}
			<section aria-labelledby="steps">
				<h2 id="steps">{prompt ? t`Oder von Hand` : way.kind === 'switch' ? t`Mit diesem Browser geht es nicht, aber so` : t`So geht es, in einer Minute`}</h2>
				<ol className={s.steps}>
					{way.steps.map((step, i) => (
						<li key={step.text}>
							<p className={s.step}>{step.text}</p>
							{i === 0 && <Spot kind={way.kind} address={address} label={step.cap?.label} />}
						</li>
					))}
				</ol>
				{way.hint && <p className={s.hint}>{way.hint}</p>}
			</section>
		</>
	);
}

/** Where to click, drawn the way it looks there. Nobody has to know what an address bar is. */
function Spot({ kind, address, label }: { kind: DesktopWay['kind']; address: string; label?: string }) {
	if (kind === 'switch') return null;
	if (kind === 'safari') {
		return (
			<div aria-hidden="true" className={`${s.bar} ${s.menu}`}>
				<b>Safari</b>
				<mark>{t({ message: 'Ablage', context: 'menu in Safari' })}</mark>
				<span>{t({ message: 'Bearbeiten', context: 'menu in Safari' })}</span>
				<span>{t({ message: 'Darstellung', context: 'menu in Safari' })}</span>
			</div>
		);
	}
	return (
		<div role="img" aria-label={label} className={s.bar}>
			<span>{address}</span>
			<mark>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
					{kind === 'chrome' ? (
						// A screen with an arrow into it
						<path d="M12 4H4.5A1.5 1.5 0 0 0 3 5.500v10A1.5 1.5 0 0 0 4.5 17h15a1.5 1.5 0 0 0 1.5-1.500V13M8.5 20.500h7M17 3v8m-3.2-3.200L17 11l3.2-3.2" />
					) : (
						// Three tiles and a plus
						<path d="M4 4h6.500v6.500H4zM4 13.500h6.500V20H4zM13.5 13.500H20V20h-6.500zM16.750 3.750v6.500M13.5 7H20" />
					)}
				</svg>
			</mark>
		</div>
	);
}
