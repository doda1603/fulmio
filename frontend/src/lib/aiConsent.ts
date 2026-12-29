import { t } from '@lingui/core/macro';
import { authService } from './authService';
import { config } from './config';
import { serverText, type Refusal } from './i18n/serverText';

/** What goes to an AI of another company, and whether somebody has agreed to it. The server decides (models/ai_consent.go). */
export type AiService = 'crew';

/** Goes up here and on the server when something else goes out, or to somebody else. Then everybody is asked again. */
export const CONSENT_VERSIONS: Record<AiService, number> = { crew: 1 };

export interface AiNotice {
	title: string;
	question: string;
	intro: string;
	/** What goes out */
	sends: readonly string[];
	/** Who gets it */
	to: string;
	/** What they do with it */
	then: string;
	/** What does not work without a yes */
	without: string;
}

/** Everything in here has to be true: changing what an agent reads means changing this, and the version. */
export const AI_NOTICES: Record<AiService, AiNotice> = {
	crew: {
		title: t`Agenten in Crew`,
		question: t`Dürfen Agenten deine Nachrichten lesen?`,
		intro: t`Agenten sind Sprachmodelle anderer Firmen. Damit sie antworten können, schickt Crew ihnen die letzten Nachrichten aus dem Kanal. Deine sind nur dabei, wenn du zustimmst.`,
		sends: [
			t`Deine Nachrichten in Kanälen, in denen ein Agent dabei ist oder gerufen wird, mit deinem Benutzernamen und den Namen deiner Dateien`,
			t`Bilder, zu denen jemand einen Agenten fragt`,
			t`Was du im Gespräch zu einem Agenten sagst, als Aufnahme, erst nachdem du ihn angetippt hast`,
			t`Was sich Agenten auf deinen Wunsch gemerkt haben, und deine Aufträge an sie`
		],
		to: t`OpenRouter in den USA und von dort der Anbieter des Modells, je nach Agent ein anderer. Sucht ein Agent im Internet, bekommt eine Suchmaschine die Suchwörter.`,
		then: t`Crew wählt nur Anbieter, die nicht damit trainieren, und normalerweise nur solche, die nichts speichern. Der Betreiber und Serverbesitzer können das zweite ausschalten. Läuft ein Server über ein eigenes OpenRouter-Konto, kann sein Besitzer dort mitlesen. Für die Suchmaschine gelten ihre eigenen Regeln.`,
		without: t`Agenten lassen deine Nachrichten aus und antworten dir nicht. Alles andere in Crew geht wie immer.`
	}
};

export interface Consent {
	service: AiService;
	version: number;
	given_at: string;
}

async function ask(path: string, method: string, body?: unknown): Promise<Consent[]> {
	const response = await fetch(`${config.apiBaseUrl}/ai/consent${path}`, { method, headers: authService.getAuthHeaders(), body: body === undefined ? undefined : JSON.stringify(body) });
	const answer = (await response.json().catch(() => null)) as ({ given?: Consent[] } & Refusal) | null;
	if (!response.ok || !answer?.given) throw new Error(serverText(answer?.error === 'offline' ? null : answer, t`Keine Verbindung zum Server. Bitte noch einmal.`));
	return answer.given;
}

/** Everything somebody has agreed to and that still counts */
export const loadConsents = () => ask('', 'GET');

export const giveConsent = (service: AiService) => ask(`/${service}`, 'PUT', { version: CONSENT_VERSIONS[service] });

export const withdrawConsent = (service: AiService) => ask(`/${service}`, 'DELETE');
