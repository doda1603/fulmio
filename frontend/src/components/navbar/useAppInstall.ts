import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { installPlatform, type InstallPromptEvent } from '$lib/authForm';
import { runsAsApp } from '$lib/native/shell';

const INSTALLED_KEY = 'pwa-installed';
const HOW_TO =
	`${t`App installieren:`}\n\n` +
	`${t`Chrome/Edge: Menü oben rechts → „App installieren“`}\n` +
	`${t`Safari (iOS): Teilen-Knopf → „Zum Home-Bildschirm“`}\n\n` +
	t`Nach der Installation verschwindet dieser Knopf von selbst.`;

function runsInstalled(): boolean {
	return runsAsApp() || localStorage.getItem(INSTALLED_KEY) === 'true';
}

/** The button „Installieren“ of the navigation: whether to show it, and what it does. */
export function useAppInstall(): { canInstall: boolean; install: () => Promise<void> } {
	const [installed, setInstalled] = useState(runsInstalled);
	const [offered, setOffered] = useState(false);
	const prompt = useRef<InstallPromptEvent | null>(null);
	const navigate = useNavigate();

	useEffect(() => {
		if (installed) return;

		const keepPrompt = (event: Event) => {
			event.preventDefault();
			prompt.current = event as InstallPromptEvent;
			setOffered(true);
		};
		const done = () => {
			prompt.current = null;
			localStorage.setItem(INSTALLED_KEY, 'true');
			setInstalled(true);
		};
		const displayMode = window.matchMedia('(display-mode: standalone)');
		const onDisplayMode = (event: MediaQueryListEvent) => {
			if (event.matches) done();
		};

		window.addEventListener('beforeinstallprompt', keepPrompt);
		window.addEventListener('appinstalled', done);
		displayMode.addEventListener('change', onDisplayMode);
		// Chromium offers it late or not at all; then the button explains how
		const timer = /Chrome/.test(navigator.userAgent) ? setTimeout(() => setOffered(true), 2000) : undefined;
		return () => {
			window.removeEventListener('beforeinstallprompt', keepPrompt);
			window.removeEventListener('appinstalled', done);
			displayMode.removeEventListener('change', onDisplayMode);
			clearTimeout(timer);
		};
	}, [installed]);

	async function install() {
		const event = prompt.current;
		if (!event) {
			if (installPlatform(navigator.userAgent, navigator.maxTouchPoints) === 'desktop') void navigate('/computer');
			else alert(HOW_TO);
			return;
		}
		await event.prompt();
		const { outcome } = await event.userChoice;
		if (outcome === 'accepted') localStorage.setItem(INSTALLED_KEY, 'true');
		prompt.current = null;
		setOffered(false);
	}

	return { canInstall: offered && !installed, install };
}
