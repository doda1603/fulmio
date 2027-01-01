import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { InstallPromptEvent } from './authForm';
import { installPrompt, justInstalled, openInstallPrompt, watchInstall } from './installPrompt';
import { get } from './store';

const offer = (prompt: () => Promise<void>) => Object.assign(new Event('beforeinstallprompt'), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) }) as unknown as InstallPromptEvent;

beforeAll(watchInstall);
beforeEach(() => {
	installPrompt.set(null);
	justInstalled.set(false);
});

it('hebt das Angebot des Browsers auf, bis es jemand nutzt, und nutzt es nur einmal', async () => {
	const prompt = vi.fn(async () => {});
	const event = offer(prompt);
	window.dispatchEvent(event);
	expect(get(installPrompt)).toBe(event);
	await openInstallPrompt(event);
	expect(prompt).toHaveBeenCalledOnce();
	expect(get(installPrompt)).toBeNull();
});

it('kommt damit zurecht, dass ein anderer Knopf es schon verbraucht hat', async () => {
	const event = offer(() => Promise.reject(new DOMException('used', 'InvalidStateError')));
	window.dispatchEvent(event);
	await expect(openInstallPrompt(event)).resolves.toBeUndefined();
	expect(get(installPrompt)).toBeNull();
});

it('merkt, dass Fulmio gerade installiert wurde, auch über das Menü des Browsers', () => {
	window.dispatchEvent(offer(async () => {}));
	window.dispatchEvent(new Event('appinstalled'));
	expect(get(justInstalled)).toBe(true);
	expect(get(installPrompt)).toBeNull();
});
