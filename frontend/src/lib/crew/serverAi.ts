import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import type { PushEnvironment } from '../push/way';
import { formatDollars, manageAt, type ManageApi, type ManageSetup, type Spend } from './adminApi';
import { crewApi, crewJson as json } from './api';
import type { ModelFacts } from './types';

/**
 * The agents of a server either run on what the superadmin offers, or on an OpenRouter account
 * of its owner, who then pays and decides (backend models/crew_server_ai.go). The key goes to
 * the server and never comes back, the page only knows its last four characters.
 */

export type PresetId = 'cheap' | 'balanced' | 'strong';

/** What the owner decides. Money in dollars, as OpenRouter bills it. */
export interface ServerLimits {
	preset: PresetId;
	paused: boolean;
	daily_total_usd: number;
	/** Per member, the owner only has the total */
	daily_user_usd: number;
	/** What all agents together write on their own in a channel */
	auto_daily: number;
	zdr_only: boolean;
	/** Members may bring agents of their own along, and those may search the internet */
	guests: boolean;
	guest_internet: boolean;
}

export interface OwnAccount extends ServerLimits {
	key_tail: string;
	connected_at: string;
}

export interface Preset {
	id: PresetId;
	/** What stands behind it right now */
	model: ModelFacts;
}

export interface ServerAi {
	/** Whether the superadmin allows accounts of their own */
	offered: boolean;
	own: OwnAccount | null;
	/** From weak to strong, fewer if there are no models */
	presets: Preset[];
}

/** What OpenRouter says about the key */
export interface KeyFacts {
	limit: number | null;
	limit_remaining: number | null;
	/** daily, weekly, monthly, or empty: it counts for good */
	limit_reset: string;
	/** The account has never bought credits */
	is_free_tier: boolean;
	expires_at: string;
	/** Where its owner finds it at OpenRouter */
	page: string;
}

/** A way to OpenRouter and back. The server knows from the state who has begun it and for which server. */
export interface SignIn {
	state: string;
	challenge: string;
}

const base = (server: string) => `/servers/${server}/ai`;

export const serverAiApi = {
	get: (server: string) => json<ServerAi>(base(server)),
	/** Only what is named changes */
	save: (server: string, change: Partial<ServerLimits>) => json(base(server), 'PUT', change),
	disconnect: (server: string) => json(base(server), 'DELETE'),
	setKey: (server: string, key: string) => json(`${base(server)}/key`, 'PUT', { key }),
	key: async (server: string) => (await json<{ key: KeyFacts }>(`${base(server)}/key`)).key,
	begin: (server: string) => json<SignIn>(`${base(server)}/sign-in`, 'POST'),
	finish: async (state: string, code: string) => (await json<{ server_id: string }>('/ai/sign-in', 'POST', { state, code })).server_id,
	setup: (server: string) => json<ManageSetup>(`${base(server)}/setup`),
	spend: (server: string, days: number) => json<Spend>(`${base(server)}/spend?days=${days}`)
};

/** Agents, models and skills of one server, for the pages the superadmin has for the whole app */
export const manageServer = (server: string): ManageApi => ({
	...manageAt(base(server)),
	tryPersona: async (agent, persona) => (await json<{ text: string }>(`${base(server)}/agents/${agent}/try`, 'POST', persona)).text,
	hearVoice: (voice) => crewApi.hearServerVoice(server, voice)
});

/** Where the models of a server are in use. One an agent was given cannot go, the presets look for another. */
export function modelUses({ agents }: ManageSetup, presets: readonly Preset[]): Map<string, { text: string; fixed: boolean }> {
	const given = new Set(agents.flatMap((a) => [a.model_id, a.fallback_id, a.voice_model_id]).filter(Boolean));
	const uses = new Map<string, { text: string; fixed: boolean }>([...given].map((id) => [id, { text: t`in Gebrauch`, fixed: true }]));
	for (const { id, model } of presets) {
		const known = uses.get(model.id);
		uses.set(model.id, { text: [known?.text, t`„${PRESETS[id].title}“`].filter(Boolean).join(' · '), fixed: !!known?.fixed });
	}
	return uses;
}

export const PRESETS: Record<PresetId, { title: string; note: string }> = {
	cheap: { title: t`Sparsam`, note: t`Für kurze Fragen und einfache Texte.` },
	balanced: { title: t`Ausgewogen`, note: t`Für fast alles im Alltag.` },
	strong: { title: t`Stark`, note: t`Für knifflige Aufgaben, kostet spürbar mehr.` }
};

/** Where OpenRouter sends people back to, see router.tsx */
export const RETURN_PATH = '/crew/openrouter';
/** Proposed there as the most the new key may spend, in all. Whoever signs in can change it. */
export const KEY_LIMIT_USD = 10;

/** The page of OpenRouter where somebody agrees. Without an origin it shows a code to copy instead of leading back. */
export function signInUrl({ challenge, state }: SignIn, origin: string | null): string {
	const query = new URLSearchParams({ code_challenge: challenge, code_challenge_method: 'S256', key_label: 'Crew', limit: String(KEY_LIMIT_USD) });
	if (origin) {
		query.set('callback_url', `${origin}${RETURN_PATH}`);
		query.set('state', state);
	}
	return `https://openrouter.ai/auth?${query}`;
}

/** Leading away and back does not work in the apps or on the home screen of an iPhone, and it would end a conversation. */
export const needsCode = (env: Pick<PushEnvironment, 'platform' | 'standalone' | 'app'>, talking: boolean): boolean => talking || env.app || (env.platform === 'ios' && env.standalone);

const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' });

function leftOf(reset: string, left: string, limit: string): string {
	if (reset === 'daily') return t`Noch ${left} von ${limit} am Tag.`;
	if (reset === 'weekly') return t`Noch ${left} von ${limit} in der Woche.`;
	if (reset === 'monthly') return t`Noch ${left} von ${limit} im Monat.`;
	return t`Noch ${left} von ${limit} insgesamt.`;
}

/** How the key is doing, and whether its owner has to do something about it. */
export function keyNote(key: KeyFacts, now = new Date()): { text: string; warn: boolean } {
	const warn = (text: string) => ({ text, warn: true });
	const end = key.expires_at ? new Date(key.expires_at) : null;
	const until = end && t`Er gilt bis ${day.format(end)}.`;
	if (end && end <= now) return warn(t`Der Schlüssel ist abgelaufen. Verbinde den Server neu.`);
	if (key.is_free_tier) return warn(t`Auf deinem OpenRouter-Konto wurde noch kein Guthaben geladen. Ohne Guthaben antwortet hier kein Agent.`);
	if (key.limit !== null && key.limit_remaining !== null) {
		if (key.limit_remaining <= 0) return warn(t`Das Limit des Schlüssels ist aufgebraucht. Erhöhe es bei OpenRouter, sonst antwortet hier kein Agent.`);
		return { text: [leftOf(key.limit_reset, formatDollars(key.limit_remaining), formatDollars(key.limit)), until].filter(Boolean).join(' '), warn: false };
	}
	return { text: [t`Bei OpenRouter hat er keine Obergrenze, es gelten nur deine Grenzen hier.`, until].filter(Boolean).join(' '), warn: false };
}

/** Part of the budget that is gone, 0 to 100. A little is never nothing. */
export function spentPercent(spent: number, budget: number): number {
	if (spent <= 0) return 0;
	return budget <= 0 ? 100 : Math.min(100, Math.max(1, Math.round((100 * spent) / budget)));
}
