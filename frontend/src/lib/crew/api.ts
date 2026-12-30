import { t } from '@lingui/core/macro';
import { authService } from '../authService';
import { language } from '../i18n/language';
import { SOURCE_LANGUAGE } from '../i18n/languages';
import type { Refusal } from '../i18n/serverText';
import { config } from '../config';
import type { Slot } from '../crypto/keySlots';
import type { CrewFilter } from './filter';
import type { Lockout, OwnReports, Reason, Subject } from './reports';
import type { CrewDigest } from './digest';
import { shownAs } from './files';
import type { PublicIdentity, StoredIdentity } from './identity';
import type { KeyringApi } from './keyring';
import type { Media } from './media';
import type { WordList } from './offence';
import type { Recording } from './recording';
import type { Envelope } from './sealing';
import { readAll, upload } from './transfer';
import type { AgentMode, ChannelKind, CrewChanges, CrewChannel, CrewFile, CrewHit, CrewImage, CrewJob, CrewLine, CrewMemory, CrewMessage, CrewPage, CrewPerson, CrewRoster, CrewSkill, CrewState, DirectAnswer, InviteInfo, Kept, NotifyLevel, OwnAgent, OwnAgents, Persona, ServerRole, ServerRoster, SealedLine, SkillText, StoredFiles } from './types';

/** An answer of the server that is not the wanted one. `message` is a sentence for the page. */
export class CrewError extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message);
	}
}

/** Worth trying again later: no connection, or the server is busy or waking up. */
export function isTemporary(error: unknown): boolean {
	return !(error instanceof CrewError) || error.status === 401 || error.status === 408 || error.status === 429 || error.status >= 500;
}

const OFFLINE = t`Keine Verbindung. Bitte später noch einmal.`;

export function problemOf(error: unknown): string {
	return error instanceof CrewError && error.message ? error.message : OFFLINE;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
	const response = await fetch(`${config.apiBaseUrl}/crew${path}`, {
		...init,
		// Not getAuthHeaders(): its content type would break the upload of images
		headers: { Authorization: `Bearer ${authService.getToken() ?? ''}`, ...init.headers }
	});
	if (response.ok) return response;
	throw refusal(response.status, await response.json().catch(() => null));
}

function refusal(status: number, data: unknown): CrewError {
	const { error, lang = SOURCE_LANGUAGE } = (data ?? {}) as Refusal;
	// The service worker answers 503 "offline" itself
	if (!error || !/[ .]/.test(error) || status === 401) return new CrewError(status, OFFLINE);
	return new CrewError(status, lang === language ? error : t`Das hat gerade nicht geklappt. Bitte noch einmal.`);
}

async function json<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
	const response = await request(path, {
		method,
		...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
	});
	return (await response.json()) as T;
}

export interface Draft {
	client_id: string;
	body: string;
	reply_to?: number;
	images: string[];
	files: string[];
	/** Instead of the body, between two people with keys */
	sealed?: Envelope;
}

export const crewApi = {
	liveUrl: () => `${new URL(config.apiBaseUrl, location.href).href.replace(/^http/, 'ws')}/crew/live`,
	state: () => json<CrewState>('/state'),
	digest: () => json<CrewDigest>('/digest'),
	/** What was said last between two people, the latest first */
	lines: async () => (await json<{ lines: CrewLine[] }>('/lines')).lines,
	page: (channel: string, at: { before?: number; after?: number; around?: number } = {}) => {
		const query = new URLSearchParams(Object.entries(at).map(([key, id]) => [key, String(id)]));
		return json<CrewPage>(`/channels/${channel}/messages?${query}`);
	},
	changes: (channel: string, since: number) => json<CrewChanges>(`/channels/${channel}/changes?since=${since}`),
	roster: (channel: string) => json<CrewRoster>(`/channels/${channel}/members`),
	send: async (channel: string, draft: Draft) => (await json<{ message: CrewMessage }>(`/channels/${channel}/messages`, 'POST', draft)).message,
	edit: async (id: number, body: string, sealed?: Envelope) => (await json<{ message: CrewMessage }>(`/messages/${id}`, 'PUT', sealed ? { sealed } : { body })).message,
	/** Encrypted texts for the search on this device, the newest first */
	sealed: (channel: string, before?: number) => json<{ lines: SealedLine[]; more: boolean }>(`/channels/${channel}/sealed${before ? `?before=${before}` : ''}`),
	/** What the filter knows, for texts only this device can read */
	words: () => json<WordList>('/words'),
	remove: async (id: number) => (await json<{ message: CrewMessage }>(`/messages/${id}`, 'DELETE')).message,
	react: async (id: number, key: string, on: boolean) => (await json<{ message: CrewMessage }>(`/messages/${id}/reactions`, 'PUT', { key, on })).message,
	markRead: (channel: string, id: number) => json(`/channels/${channel}/read`, 'PUT', { id }),
	setNotify: (channel: string, notify: NotifyLevel) => json(`/channels/${channel}/notify`, 'PUT', { notify }),
	createServer: (name: string) => json<{ id: string; channel_id: string }>('/servers', 'POST', { name }),
	renameServer: (server: string, name: string) => json(`/servers/${server}`, 'PUT', { name }),
	deleteServer: (server: string) => json(`/servers/${server}`, 'DELETE'),
	leaveServer: (server: string) => json(`/servers/${server}/leave`, 'POST'),
	/** For all of its channels, also those that come later */
	setServerNotify: (server: string, notify: NotifyLevel) => json(`/servers/${server}/notify`, 'PUT', { notify }),
	/** The most voice, camera and screen may take, in all voice channels of a server or in one */
	setServerMedia: (server: string, media: Media) => json(`/servers/${server}/media`, 'PUT', media),
	setServerFilter: (server: string, strict: boolean) => json(`/servers/${server}/filter`, 'PUT', { strict }),
	setFilter: (filter: CrewFilter) => json('/filter', 'PUT', filter),
	/** Whether others see that this account is writing, and it sees that of them */
	setTyping: (on: boolean) => json('/typing', 'PUT', { on }),
	/** Whether the other person of a conversation sees what this account has read, and it sees that of them */
	setReads: (on: boolean) => json('/receipts', 'PUT', { on }),
	/** The pictures of one channel, whatever the filter says */
	showPictures: (channel: string, show: boolean) => json(`/channels/${channel}/pictures`, 'PUT', { show }),
	setChannelMedia: (channel: string, media: Media) => json(`/channels/${channel}/media`, 'PUT', media),
	serverRoster: (server: string) => json<ServerRoster>(`/servers/${server}/members`),
	setRole: (server: string, user: string, role: ServerRole) => json(`/servers/${server}/members/${user}`, 'PUT', { role }),
	removeFromServer: (server: string, user: string) => json(`/servers/${server}/members/${user}`, 'DELETE'),
	/** Asks somebody by name. They are in once they have agreed. */
	invite: (server: string, username: string) => json<{ username: string; fresh: boolean; member: boolean }>(`/servers/${server}/invitations`, 'POST', { username }),
	uninvite: (server: string, user: string) => json(`/servers/${server}/invitations/${user}`, 'DELETE'),
	answerInvitation: (server: string, accept: boolean) => json<{ channel_id: string }>(`/invitations/${server}`, 'POST', { accept }),
	createInvite: (server: string) => json(`/servers/${server}/invite`, 'POST'),
	revokeInvite: (server: string) => json(`/servers/${server}/invite`, 'DELETE'),
	inviteInfo: (code: string) => json<InviteInfo>(`/invites/${encodeURIComponent(code)}`),
	joinByInvite: (code: string) => json<{ channel_id: string }>(`/invites/${encodeURIComponent(code)}`, 'POST'),
	create: async (server: string, kind: ChannelKind, name: string, topic: string, isPublic: boolean) =>
		(await json<{ id: string }>('/channels', 'POST', { server_id: server, kind, name, topic, is_public: isPublic })).id,
	/** People from the servers of this account, for a direct message */
	people: async () => (await json<{ people: CrewPerson[] }>('/people')).people,
	/** Opens the conversation. With somebody who does not know this account it takes a request with a few words. */
	openDirect: (username: string, body = '') => json<DirectAnswer>('/direct', 'POST', { username, body }),
	answerRequest: (id: string, accept: boolean) => json<{ id?: string }>(`/requests/${id}`, 'POST', { accept }),
	withdrawRequest: (id: string) => json(`/requests/${id}`, 'DELETE'),
	block: (user: string) => json(`/blocks/${user}`, 'PUT'),
	unblock: (user: string) => json(`/blocks/${user}`, 'DELETE'),
	/** Puts something in front of the operator. `proof`: of an encrypted message what it says, and what shows that it is real. */
	report: (subject: Subject, reason: Reason, note: string, proof: { text: string; key: string; files?: string } | null = null) =>
		json('/reports', 'POST', {
			reason,
			note,
			...proof,
			...(subject.kind === 'message' ? { message_id: subject.message.id } : subject.kind === 'request' ? { request_id: subject.request.id } : { user_id: subject.person.id })
		}),
	reports: () => json<OwnReports>('/reports'),
	seeReports: () => json('/reports/seen', 'POST'),
	/** Why somebody has no Crew any more. The one question that is open without it. */
	lockout: () => json<Lockout>('/lockout'),
	closeDirect: (channel: string) => json(`/channels/${channel}/close`, 'POST'),
	/** How devices find each other for a conversation */
	/** What somebody said to an agent. Answers once it is written down. */
	ask: async (channel: string, agent: string, wav: Blob) =>
		(await (await request(`/channels/${channel}/voice/ask/${agent}`, { method: 'POST', body: wav, headers: { 'Content-Type': 'audio/wav' } })).json()) as { text: string; run: string; speaks: boolean },
	/** A sentence an agent has just said */
	clip: async (id: string) => (await request(`/voice/clips/${id}.mp3`)).arrayBuffer(),
	ice: async () => (await json<{ servers: RTCIceServer[] }>('/voice/ice')).servers,
	update: (channel: string, name: string, topic: string) => json(`/channels/${channel}`, 'PUT', { name, topic }),
	setVisibility: (channel: string, isPublic: boolean, releaseHistory: boolean) =>
		json(`/channels/${channel}/visibility`, 'PUT', { is_public: isPublic, release_history: releaseHistory }),
	deleteChannel: (channel: string) => json(`/channels/${channel}`, 'DELETE'),
	leave: (channel: string) => json(`/channels/${channel}/leave`, 'POST'),
	/** Brings somebody from the server into a private channel */
	addMember: (channel: string, user: string) => json<{ joined: boolean }>(`/channels/${channel}/members`, 'POST', { user_id: user }),
	removeMember: (channel: string, user: string) => json(`/channels/${channel}/members/${user}`, 'DELETE'),
	search: async (text: string, channel?: string) =>
		(await json<{ hits: CrewHit[] }>(`/search?${new URLSearchParams({ q: text, ...(channel ? { channel } : {}) })}`)).hits,
	upload: async (channel: string, image: Blob) => {
		const form = new FormData();
		form.append('photo', image, 'bild');
		return (await (await request(`/channels/${channel}/photos/upload`, { method: 'POST', body: form })).json()) as CrewImage;
	},
	/** `recording` for a voice message */
	uploadFile: async (channel: string, file: Blob, name: string, onProgress: (part: number) => void, signal: AbortSignal, recording?: Recording) => {
		const url = `${config.apiBaseUrl}/crew/channels/${channel}/${recording ? 'recordings' : 'files'}/upload`;
		const { status, data } = await upload(url, authService.getToken() ?? '', file, name, onProgress, signal, recording && { length_ms: String(recording.length_ms), wave: recording.wave });
		if (status !== 200) throw refusal(status, data);
		return data as CrewFile;
	},
	/** Something encrypted between two people. What it is the server does not get to know. */
	uploadSealed: async (channel: string, file: Blob, onProgress: (part: number) => void, signal: AbortSignal) => {
		const { status, data } = await upload(`${config.apiBaseUrl}/crew/channels/${channel}/sealed/upload`, authService.getToken() ?? '', file, 'x', onProgress, signal);
		if (status !== 200) throw refusal(status, data);
		return data as CrewFile;
	},
	/** `reported`: for the superadmin, who sees it because of a report. The same for images. */
	file: async (file: Pick<CrewFile, 'id' | 'name' | 'mime' | 'size' | 'length_ms'>, reported: boolean, onProgress: (part: number) => void, signal: AbortSignal) =>
		readAll(await request(`${reported ? '/admin' : ''}/files/${file.id}`, { signal }), file.size, shownAs(file).type, onProgress),
	image: async (id: string, reported = false) => (await request(`${reported ? '/admin' : ''}/images/${id}.jpg`)).blob(),
	/** What a shorter time would mean, before somebody chooses it */
	kept: (channel: string) => json<Kept>(`/channels/${channel}/keep`),
	setKeep: (channel: string, days: number) => json(`/channels/${channel}/keep`, 'PUT', { days }),
	channelFiles: (channel: string, what: 'pictures' | 'files' | 'recordings', largest: boolean, skip: number) =>
		json<StoredFiles>(`/channels/${channel}/files?${what}=1&largest=${largest ? 1 : 0}&skip=${skip}`),
	/** Everything this account has uploaded, the largest first. `limit` is 0 without one. */
	myFiles: (skip: number) => json<StoredFiles & { used: number; limit: number }>(`/storage?skip=${skip}`),
	/** `wordless`: an encrypted message has no text, so without this all of it can go. The server cannot know. */
	removeFile: (id: string, wordless = false) => json(`/attachments/${id}${wordless ? '?empty=1' : ''}`, 'DELETE'),
	putAgent: (channel: string, agent: string, setup: { mode: AgentMode; model_id: string; persona: Persona }) => json(`/channels/${channel}/agents/${agent}`, 'PUT', setup),
	removeAgent: (channel: string, agent: string) => json(`/channels/${channel}/agents/${agent}`, 'DELETE'),
	/** Sample answer with a persona that is not saved. Without a channel for the superadmin. */
	tryPersona: async (agent: string, persona: Persona, channel?: string) =>
		(await json<{ text: string }>(channel ? `/channels/${channel}/agents/${agent}/try` : `/admin/agents/${agent}/try`, 'POST', persona)).text,
	/** Whether agents may work in a private channel on the account of the owner of the server */
	allowOwnKey: (channel: string, allow: boolean) => json(`/channels/${channel}/own-key`, 'PUT', { allow }),
	stop: (channel: string, run = '') => json(`/channels/${channel}/stop`, 'POST', { run }),
	jobs: async (channel: string) => (await json<{ jobs: CrewJob[] }>(`/channels/${channel}/jobs`)).jobs,
	saveJob: (channel: string, job: Pick<CrewJob, 'agent_id' | 'prompt' | 'days' | 'time' | 'date' | 'active'>, id?: string) =>
		json(`/channels/${channel}/jobs${id ? `/${id}` : ''}`, id ? 'PUT' : 'POST', job),
	deleteJob: (channel: string, id: string) => json(`/channels/${channel}/jobs/${id}`, 'DELETE'),
	/** What the agents of a channel have kept. `release` lets them use something from the private time again. */
	memory: (channel: string) => json<{ on: boolean; entries: CrewMemory[] }>(`/channels/${channel}/memory`),
	saveMemory: (channel: string, text: string, id?: string, release = false) => json(`/channels/${channel}/memory${id ? `/${id}` : ''}`, id ? 'PUT' : 'POST', { text, release }),
	deleteMemory: (channel: string, id: string) => json(`/channels/${channel}/memory/${id}`, 'DELETE'),
	switchMemory: (channel: string, on: boolean) => json(`/channels/${channel}/memory`, 'PUT', { on }),
	skills: (channel: string) => json<{ own: CrewSkill[]; shared: CrewSkill[] }>(`/channels/${channel}/skills`),
	saveSkill: (channel: string, skill: SkillText, id?: string) => json(`/channels/${channel}/skills${id ? `/${id}` : ''}`, id ? 'PUT' : 'POST', skill),
	acceptSkill: (channel: string, id: string) => json(`/channels/${channel}/skills/${id}/accept`, 'POST'),
	deleteSkill: (channel: string, id: string) => json(`/channels/${channel}/skills/${id}`, 'DELETE'),
	ownAgents: () => json<OwnAgents>('/agents'),
	saveOwnAgent: (agent: OwnAgent) => json<{ id: string }>(`/agents${agent.id ? `/${agent.id}` : ''}`, agent.id ? 'PUT' : 'POST', agent),
	deleteOwnAgent: (id: string) => json(`/agents/${id}`, 'DELETE'),
	tryOwnAgent: async (id: string, persona: Persona) => (await json<{ text: string }>(`/agents/${id}/try`, 'POST', persona)).text,
	/** A sentence in a voice */
	hearVoice: async (id: string) => (await request(`/voices/${id}.mp3`)).blob(),
	/** The same, paid by a server with an account of its own */
	hearServerVoice: async (server: string, id: string) => (await request(`/servers/${server}/ai/voices/${id}.mp3`)).blob(),
	uploadAvatar: async (image: Blob) => ((await (await request('/avatars', { method: 'POST', body: image, headers: { 'Content-Type': image.type } })).json()) as { id: string }).id,
	avatar: async (id: string) => (await request(`/avatars/${id}.jpg`)).blob(),
	/** For the superadmin, in channels they are a member of without running them */
	adminRemove: async (id: number) => (await json<{ message: CrewMessage }>(`/admin/messages/${id}`, 'DELETE')).message
};

export type CrewApi = typeof crewApi;

/** The keys of an account, see keyring.ts. The server does not say whose they are, it is known. */
export const keysApi = (user: string): KeyringApi => ({
	async get() {
		const { identity, pass_until } = await json<{ identity: Omit<StoredIdentity, 'user'> | null; pass_until: string | null }>('/keys');
		return { identity: identity && { ...identity, user }, pass_until };
	},
	put: ({ user: _, ...stored }, password = '') => json('/keys', 'PUT', { ...stored, password }),
	putRecovery: (version, slot, password) => json('/keys/recovery', 'PUT', { version, slot, password }),
	putPass: (version, slot) => json<{ until: string }>('/keys/pass', 'PUT', { version, slot }),
	dropPass: () => json('/keys/pass', 'DELETE'),
	claimPass: async () => (await json<{ slot: Slot<'device'> | null }>('/keys/pass/claim', 'POST')).slot,
	async peer(channel) {
		const { user: other, identities } = await json<{ user: string; identities: Omit<PublicIdentity, 'user'>[] }>(`/channels/${channel}/peer-keys`);
		return { user: other, identities: identities.map((identity) => ({ ...identity, user: other })) };
	}
});

/** For the pages of settings (adminApi.ts, serverAi.ts) */
export { json as crewJson };
