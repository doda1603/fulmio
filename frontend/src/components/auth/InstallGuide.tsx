import { t } from '@lingui/core/macro';
import { useState } from 'react';
import type { InstallPlatform, InstallPromptEvent } from '$lib/authForm';
import { androidApp } from '$lib/appDownload';
import { desktopWay } from '$lib/desktopInstall';
import { linkOrigin } from '$lib/native/shell';
import { browserOf, installSteps, type Step } from '$lib/push/way';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { secondaryButton } from './ui';

const ON_ANDROID: Step[] = [
	{ text: t`Oben rechts das Chrome-Menü öffnen`, cap: { icon: 'dots-three-vertical', label: t`Menü` } },
	{ text: t`Eintrag wählen`, cap: { icon: 'download-simple', label: t`App installieren` } },
	{ text: t`Mit „Installieren“ bestätigen` }
];

function stepsOn(platform: InstallPlatform): Step[] {
	if (platform === 'android') return ON_ANDROID;
	if (platform === 'ios') return installSteps(browserOf(navigator.userAgent));
	return desktopWay(navigator.userAgent, `${new URL(linkOrigin()).host}/computer`).steps;
}

interface Props {
	platform: InstallPlatform;
	/** The browser's own install dialog. It opens once, then the prompt is used up. */
	prompt: InstallPromptEvent | null;
	onPromptUsed: () => void;
}

export function InstallGuide({ platform, prompt, onPromptUsed }: Props) {
	const [installed, setInstalled] = useState(false);
	// Only some servers have an app of their own to hand out
	const own = useLoaded(platform, async () => (platform === 'android' ? androidApp() : null)).data;

	async function install(event: InstallPromptEvent) {
		await event.prompt();
		const { outcome } = await event.userChoice;
		if (outcome === 'accepted') {
			setInstalled(true);
			localStorage.setItem('pwa-installed', 'true');
		}
		onPromptUsed();
	}

	return (
		<section className="au-panel rounded-3xl p-5" aria-labelledby="install-title">
			<div className="flex items-center gap-3">
				<span className="au-module-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl">
					<Icon name={platform === 'desktop' ? 'laptop' : 'device-mobile'} duotone className="h-5 w-5" />
				</span>
				<div className="min-w-0">
					<h2 id="install-title" className="m-0 text-[15px] font-semibold text-(--au-ink)">
						{t`Als App installieren`}
					</h2>
					<p className="m-0 text-[13px] text-(--au-ink-3)">{platform === 'desktop' ? t`Mit eigenem Fenster und eigenem Symbol` : t`Startet vom Home-Bildschirm, ohne Adressleiste`}</p>
				</div>
			</div>

			{installed ? (
				<p className="m-0 mt-4 flex items-center gap-2 text-sm font-semibold text-(--au-ok)">
					<Icon name="check-circle" duotone className="h-5 w-5" />{' '}{t`Installiert`}
				</p>
			) : prompt ? (
				<button type="button" className={`${secondaryButton} mt-4`} onClick={() => install(prompt)}>
					<Icon name="download-simple" className="h-5 w-5" />
					{t`Jetzt installieren`}
				</button>
			) : (
				<ol className="m-0 mt-4 flex list-none flex-col gap-3 p-0">
					{stepsOn(platform).map((step, i) => (
						<li key={step.text} className="flex items-start gap-3 text-sm text-(--au-ink-2)">
							<span className="au-step-num flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums">{i + 1}</span>
							<span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 pt-0.5">
								{step.text}{' '}
								{step.cap && (
									<span className="au-cap inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] font-semibold text-(--au-ink)">
										<Icon name={step.cap.icon} className="h-4 w-4" />
										{step.cap.label}
									</span>
								)}
							</span>
						</li>
					))}
				</ol>
			)}
			{own && (
				<p className="m-0 mt-4 border-t border-(--au-line) pt-4 text-sm text-(--au-ink-2)">
					{t`Telefonierst du oft in Crew? In der eigenen App laufen Gespräche auch bei ausgeschaltetem Bildschirm weiter.`}{' '}
					<PageLink href="/android" className="font-semibold text-(--au-ink) underline underline-offset-4">
						{t`Fulmio für Android`}
					</PageLink>
				</p>
			)}
		</section>
	);
}
