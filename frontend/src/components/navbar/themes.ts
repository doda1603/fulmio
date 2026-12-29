import { t } from '@lingui/core/macro';
import { authService, type ThemePreference } from '$lib/authService';
import { themeManager } from '$lib/stores/theme';

export const THEMES: { value: ThemePreference; label: string; icon: string }[] = [
	{ value: 'light', label: t`Hell`, icon: 'sun' },
	{ value: 'dark', label: t`Dunkel`, icon: 'moon' },
	{ value: 'system', label: 'System', icon: 'system' }
];

export const themeOption = (theme: ThemePreference) => THEMES.find((option) => option.value === theme) ?? THEMES[2];

/** Shows it at once, on the other devices with their next start */
export function changeTheme(theme: ThemePreference) {
	themeManager.setTheme(theme);
	authService.updateThemePreference(theme).catch((error: unknown) => console.error('Theme update error:', error));
}
