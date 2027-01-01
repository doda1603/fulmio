import { config } from './config';

/** The app for Android from our own page */
export interface AndroidApp {
	version: string;
	size: number;
	url: string;
}

/** Null if this server has none to hand out (backend: app_release.go). */
export async function androidApp(): Promise<AndroidApp | null> {
	const response = await fetch(`${config.apiBaseUrl}/app/versions`);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const { direct } = (await response.json()) as { direct?: { newest?: unknown; size?: unknown } };
	if (typeof direct?.newest !== 'string' || typeof direct.size !== 'number') return null;
	return { version: direct.newest, size: direct.size, url: `${config.apiBaseUrl}/app/android/fulmio.apk` };
}
