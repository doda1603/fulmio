import { t } from '@lingui/core/macro';
import { parseDecimal } from '../consumptionFormat';
import { locale } from '../i18n/language';
import { crewApi, crewJson as json } from './api';
import type { Removal, ReportCase } from './reports';
import type { AgentMode, CrewSkill, ModelFacts, OwnAgent, Persona, SkillText, VoiceChoice } from './types';

/** Settings of the superadmin. Money in dollars, as OpenRouter bills it. */
export interface CrewSettings {
	paused: boolean;
	daily_total_usd: number;
	daily_user_usd: number;
	others_auto_daily: number;
	channels_per_user: number;
	zdr_only: boolean;
	/** Agents users make themselves */
	agents_per_user: number;
	/** Empty: the first one users may choose */
	agent_model: string;
	agent_internet: boolean;
	/** Owners of servers may use an OpenRouter account of their own */
	own_keys: boolean;
}

export interface AdminModel extends ModelFacts {
	context_length: number;
	user_choice: boolean;
}

export interface AdminAgent extends OwnAgent {
	fallback_id: string;
	persona_locked: boolean;
	max_tokens: number;
	auto_daily: number;
	/** Empty for those of the superadmin */
	owner_id: string;
}

export interface LimitRow {
	channel_id: string;
	channel_name: string;
	owner_name: string;
	agent_id: string;
	agent_name: string;
	mode: AgentMode;
	/** Limit of the agent, counts as long as `limit` is null */
	default: number;
	limit: number | null;
	today: number;
}

/** What the pages for agents, models and skills show, for the whole app or for one server */
export interface ManageSetup {
	agents: AdminAgent[];
	models: AdminModel[];
	voices: VoiceChoice[];
	/** Skills for all channels */
	skills: CrewSkill[];
}

/** What they can do. The server checks with every request who may. */
export interface ManageApi {
	catalog: () => Promise<AdminModel[]>;
	/** Asks models like an agent would. Fails if none of them answers, the catalog does not say reliably whether they are on offer. */
	measure: (ids: string[]) => Promise<unknown>;
	saveModels: (models: Pick<AdminModel, 'id' | 'user_choice'>[]) => Promise<unknown>;
	saveAgent: (agent: AdminAgent) => Promise<unknown>;
	deleteAgent: (id: string) => Promise<unknown>;
	/** Sample answer with a persona that is not saved */
	tryPersona: (agent: string, persona: Persona) => Promise<string>;
	hearVoice: (voice: string) => Promise<Blob>;
	saveSkill: (skill: SkillText, id?: string) => Promise<unknown>;
	deleteSkill: (id: string) => Promise<unknown>;
}

export interface AdminSetup extends ManageSetup {
	settings: CrewSettings;
	limits: LimitRow[];
	/** Names of the people who have made agents, by id */
	owners: Record<string, string>;
	/** Whether the server has a key for OpenRouter */
	ready: boolean;
	/** Whether it can keep the keys of others (CREW_KEY_SECRET), and how many servers have left one */
	own_keys_ready: boolean;
	own_keys_servers: number;
}

export interface SpendLine {
	key: string;
	label: string;
	runs: number;
	messages: number;
	searches: number;
	cost: number;
}

export interface Spend {
	days: number;
	agent: SpendLine[];
	payer: SpendLine[];
	channel: SpendLine[];
	day: SpendLine[];
}

export type StorageState =
	| { ready: false }
	| {
			ready: true;
			/** A private bucket only for Crew. Without it files lie in the older one, which can be read publicly. */
			own: boolean;
			count: number;
			size: number;
			/** Still in the storage of before */
			moving: number;
			/** Could not be deleted so far, the server goes on trying */
			stuck: number;
	  };

/** What a trial with a small file has shown */
export interface StorageCheck {
	works: boolean;
	private: boolean;
	encrypted: boolean;
	deletes: boolean;
}

/** The same requests under another address */
export const manageAt = (base: string): Omit<ManageApi, 'tryPersona' | 'hearVoice'> => ({
	catalog: async () => (await json<{ models: AdminModel[] }>(`${base}/catalog`)).models,
	measure: (ids) => json(`${base}/tempo`, 'POST', { ids }),
	saveModels: (models) => json(`${base}/models`, 'PUT', { models: models.map(({ id, user_choice }) => ({ id, user_choice })) }),
	saveAgent: (agent) => json(`${base}/agents${agent.id ? `/${agent.id}` : ''}`, agent.id ? 'PUT' : 'POST', agent),
	deleteAgent: (id) => json(`${base}/agents/${id}`, 'DELETE'),
	saveSkill: (skill, id) => json(`${base}/skills${id ? `/${id}` : ''}`, id ? 'PUT' : 'POST', skill),
	deleteSkill: (id) => json(`${base}/skills/${id}`, 'DELETE')
});

/** What the operator adds to the list of the filter, and what it leaves alone */
export interface WordLists {
	add: string[];
	allow: string[];
}

export const adminApi = {
	...manageAt('/admin'),
	tryPersona: (agent: string, persona: Persona) => crewApi.tryPersona(agent, persona),
	hearVoice: (voice: string) => crewApi.hearVoice(voice),
	words: () => json<WordLists>('/admin/words'),
	setWords: (lists: WordLists) => json<WordLists>('/admin/words', 'PUT', lists),
	reports: () => json<{ open: ReportCase[]; settled: ReportCase[] }>('/admin/reports'),
	settleReport: (id: string, { remove, lock, answer }: { remove: Removal; lock: boolean; answer: string }) =>
		json(`/admin/reports/${id}`, 'PUT', { remove: remove !== '', whole: remove === 'message' ? '' : remove, lock, answer }),
	storage: () => json<StorageState>('/admin/storage'),
	checkStorage: () => json<StorageCheck>('/admin/storage/check', 'POST'),
	setup: () => json<AdminSetup>('/admin/setup'),
	saveSettings: (settings: CrewSettings) => json('/admin/settings', 'PUT', settings),
	setLimit: (channel: string, agent: string, limit: number | null) => json(`/admin/channels/${channel}/agents/${agent}/limit`, 'PUT', { limit }),
	spend: (days: number) => json<Spend>(`/admin/spend?days=${days}`)
};

const dollars = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const finer = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Small amounts with four digits, otherwise a day of answers reads as 0,00 $. */
export const formatDollars = (value: number) => t`${(value > 0 && value < 1 ? finer : dollars).format(value)} $`;

/** Price per million tokens, the way everybody compares them. */
export const pricePerMillion = (perToken: number) => t`${dollars.format(perToken * 1e6)} $`;

/** Reads what somebody types, the way the language writes numbers. Empty is not a number. */
export function readNumber(text: string): number | null {
	const value = parseDecimal(text);
	return value === null || value < 0 ? null : value;
}

/** Catalog entries that fit what was typed, cheap ones first. */
export function searchModels(catalog: readonly AdminModel[], text: string, taken: ReadonlySet<string>, limit = 12): AdminModel[] {
	const words = text.toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];
	return catalog
		.filter((m) => !taken.has(m.id) && words.every((word) => `${m.name} ${m.id}`.toLowerCase().includes(word)))
		.sort((a, b) => a.completion_price - b.completion_price || a.name.localeCompare(b.name))
		.slice(0, limit);
}
