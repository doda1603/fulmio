import { t } from '@lingui/core/macro';
import { serverText, type Refusal } from '../i18n/serverText';

/**
 * Why a request to the API did not work, as a sentence for the person. `response` is null if none arrived.
 * Without a network the service worker answers itself, with the word `offline` where a sentence belongs.
 */
export async function whyNot(response: Response | null, fallback: string): Promise<string> {
	const refusal: Refusal | null = response && (await response.json().catch(() => null));
	if (!response || refusal?.error === 'offline') return t`Keine Verbindung. Bitte später noch einmal.`;
	return serverText(refusal, fallback);
}
