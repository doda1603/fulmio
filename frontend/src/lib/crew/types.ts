/** Crew: channels for people and AI agents. What the server sends (backend models/crew.go). */

import { t } from '@lingui/core/macro';
import type { CrewFilter } from './filter';
import type { Media } from './media';
import type { Envelope } from './sealing';

export type NotifyLevel = 'all' | 'mentions' | 'none';

/** In a voice channel people talk, next to its messages. A direct one belongs to two people. */
export type ChannelKind = 'text' | 'voice' | 'direct';

export interface CrewMe {
	id: string;
	username: string;
	/** May read every channel, private ones included, but no direct messages of others */
	superadmin: boolean;
}

/** One per server is the owner. Moderators invite people and run the channels they are in. */
export type ServerRole = 'owner' | 'mod' | 'member';

/** A circle of people with channels of its own */
export interface CrewServer {
	id: string;
	name: string;
	/** Of this account */
	role: ServerRole;
	/** For channels that come later */
	notify: NotifyLevel;
	member_count: number;
	/** The most its voice channels allow, missing in copies from before */
	media?: Media;
	/** What the filter finds is not accepted here at all */
	strict?: boolean;
	/** Whose OpenRouter account its agents run on. Empty for what the superadmin offers, missing in copies from before. */
	ai_owner?: string;
}

/** Waits for a yes or no of this account */
export interface CrewInvitation {
	server_id: string;
	name: string;
	by_name: string;
	member_count: number;
}

/** A stranger wants to write. Becomes a conversation once this account agrees. */
export interface CrewRequest {
	id: string;
	from_id: string;
	from_name: string;
	body: string;
	created_at: string;
}

/** One of this account. The name is as it was typed, the server does not say whether anybody has it. */
export interface SentRequest {
	id: string;
	to_name: string;
	created_at: string;
}

/** `stranger`: say who you are first, `asked`: the request is on its way */
export interface DirectAnswer {
	id?: string;
	stranger?: boolean;
	asked?: boolean;
}

/** Where an invite link leads */
export interface InviteInfo extends CrewInvitation {
	/** Is in it already */
	member: boolean;
}

export interface ServerMember {
	user_id: string;
	username: string;
	role: ServerRole;
}

export interface ServerRoster {
	members: ServerMember[];
	/** Only for those who may invite: who has not answered yet, and the link, empty without one */
	invited: CrewPerson[];
	link: { code: string; expires_at: string | null };
}

export interface CrewChannel {
	id: string;
	/** Empty for a direct one */
	server_id: string;
	server_name: string;
	kind: ChannelKind;
	name: string;
	topic: string;
	/** Open: everybody on the server is in it */
	is_public: boolean;
	/** Earlier messages belong to the members of the time when it was private */
	history_hidden: boolean;
	/** This person has been there from the start and may release what was said before. Older servers do not say it. */
	knows_past?: boolean;
	/** Who has made it */
	owner_id: string;
	owner_name: string;
	/** This account runs it: owner and moderators of the server, and who has made it */
	manages: boolean;
	member_count: number;
	rev: number;
	last_message_id: number;
	last_message_at: string | null;
	last_read_id: number;
	notify: NotifyLevel;
	unread: number;
	mentions: number;
	/** Only direct channels: the other person, whose name the channel then has. Missing if the account is gone. */
	peer_id?: string;
	/** Only direct channels: the last message the other person has read. Missing if there is none, or if one of the two does not show it. */
	peer_read_id?: number;
	/** Only direct channels: put away until the next message */
	closed?: boolean;
	/** Only direct channels: the two share no server */
	stranger?: boolean;
	/** This account wants to see the pictures here, whatever its filter says */
	show_pictures?: boolean;
	/** Days pictures and files stay, 0 for good. None of them goes before `keep_from`. */
	keep_days?: number;
	/** The agents would run on the account of the owner of the server, who does not read all of this private channel. `ask`: nobody has agreed yet. */
	own_key?: 'ask' | 'yes';
	keep_from?: string | null;
	/** Only in voice channels: the most this one allows, next to its server */
	media?: Media;
	/** Only direct channels: the texts are encrypted, and it stays that way */
	sealed?: boolean;
}

/**
 * Why an encrypted text is not to be read. `device`: the keys are not on this one. `old`: it was
 * encrypted with earlier ones it never had. `wait`: not without a connection. `broken`: damaged, or
 * somebody has changed something about it.
 */
export type Lock = 'device' | 'old' | 'wait' | 'broken';

/** Somebody to write to */
export interface CrewPerson {
	user_id: string;
	username: string;
}

export interface CrewMember {
	user_id: string;
	username: string;
	/** On the server, empty between two people */
	role: ServerRole | '';
}

/** Somebody in a voice channel. `id` belongs to the device, not to the account. */
export interface VoicePerson {
	id: string;
	user_id: string;
	username: string;
	muted: boolean;
	/** Sends its camera or its screen */
	camera?: boolean;
	screen?: boolean;
}

/** What two devices tell each other to connect. `tag` names the attempt, older ones no longer count. */
export type VoiceSignal =
	| { kind: 'offer' | 'answer'; tag: string; sdp: string }
	| { kind: 'way'; tag: string; candidate: RTCIceCandidateInit }
	| { kind: 'again' }
	/** Whether this device looks at the pictures. Nobody has to send them for nothing. */
	| { kind: 'watch'; on: boolean };

export type VoiceEvent = { t: 'voice'; channel: string } & (
	/** `age_ms`: how long the conversation has been going on. Missing as long as a call only rings. */
	| { a: 'people'; people: VoicePerson[]; age_ms?: number }
	| { a: 'joined'; people: VoicePerson[]; fresh?: boolean }
	| { a: 'signal'; from: string; data: VoiceSignal }
	| { a: 'refused'; problem: string }
	/** The camera or the screen does not fit next to those of the others */
	| { a: 'blocked'; what: 'camera' | 'screen'; problem: string }
	| { a: 'replaced' }
	/** `hung_up`: between two people, the other one has */
	| { a: 'ended'; hung_up?: boolean }
	/** A piece of what an agent says, `last` comes without one */
	| { a: 'speech'; run: string; agent: string; clip?: string; last?: boolean; problem?: string; problems?: Problems }
	/** An agent was interrupted, all of them without a run */
	| { a: 'hush'; run: string }
);

/** `mention` answers when somebody calls it, `listen` reads along and speaks up by itself */
export type AgentMode = 'mention' | 'listen';

/** What everybody may know about an AI agent */
export interface CrewAgent {
	id: string;
	name: string;
	description: string;
	model_id: string;
	/** Answers in conversations, empty: the same */
	voice_model_id: string;
	internet: boolean;
	persona_name: string;
	persona_avatar: string;
	/** Only the superadmin decides how it appears */
	persona_locked: boolean;
	/** Empty for those of the superadmin, they are for everybody */
	owner_id: string;
	owner_name?: string;
	/** Only for those of a server with an OpenRouter account of its own, they work nowhere else */
	server_id?: string;
	/** Has a voice, otherwise it answers in writing in voice channels too */
	speaks: boolean;
}

/** What is known about a model somebody can choose (models/crew_agents.go) */
export interface ModelFacts {
	id: string;
	name: string;
	/** Dollars per token */
	prompt_price: number;
	completion_price: number;
	images: boolean;
	/** Intelligence Index of Artificial Analysis, 0 if nobody has rated it, and the best one there is */
	score: number;
	top_score: number;
	/** Milliseconds until Crew has the first sentence, 0 if not measured */
	sentence_ms: number;
	/** Day it is switched off, 2027-02-09 */
	expires: string;
	/** No longer in the catalog */
	gone: boolean;
}

/** What makes an agent, whoever it belongs to */
export interface AgentText {
	name: string;
	description: string;
	role: string;
	persona_text: string;
	persona_name: string;
	persona_avatar: string;
}

/** An agent somebody has made. Length and limits are up to the superadmin. */
export interface OwnAgent extends AgentText {
	id: string;
	/** Empty: the one the superadmin has chosen for agents of users */
	model_id: string;
	/** Answers in conversations, empty: the same */
	voice_model_id: string;
	internet: boolean;
	voice: string;
	active: boolean;
}

export interface VoiceChoice {
	id: string;
	name: string;
}

export interface OwnAgents {
	agents: OwnAgent[];
	/** How many somebody may have */
	most: number;
	internet: boolean;
	voices: VoiceChoice[];
}

/** Something the agents of a channel know from now on */
export interface CrewMemory {
	id: string;
	text: string;
	by_id: string;
	by_name: string;
	agent_name: string;
	/** From the time when the channel was private, agents do not use it */
	hidden: boolean;
	created_at: string;
	may_change: boolean;
}

export interface SkillText {
	name: string;
	/** When it helps */
	note: string;
	body: string;
}

export interface CrewSkill extends SkillText {
	id: string;
	/** By an agent, not in use before the owner of the channel agrees */
	proposed: boolean;
	by_name: string;
	agent_name: string;
	hidden: boolean;
	updated_at: string;
}

/** Stands below a message of an agent */
export interface CrewNote {
	kind: 'remembered' | 'forgot' | 'skill' | 'proposed';
	text: string;
}

export interface NoteCounts {
	memories: number;
	skills: number;
	proposals: number;
}

/** An agent that belongs to a channel */
export interface ChannelAgent {
	agent_id: string;
	mode: AgentMode;
	/** Empty: the model of the agent */
	model_id: string;
	/** Only for the owner of the channel */
	persona_text: string;
	persona_name: string;
	persona_avatar: string;
	/** Messages a day it may write on its own here, and how many it wrote */
	auto_limit: number;
	auto_today: number;
}

export interface Persona {
	text: string;
	name: string;
	avatar: string;
}

/** What was said last between two people, and the state of the conversation it was read from */
export interface CrewLine {
	channel_id: string;
	rev: number;
	last: CrewReply;
}

/** An agent at work */
export interface AgentRun {
	run: string;
	agent: string;
	label: string;
	avatar: string;
	state: 'waiting' | 'writing' | 'failed';
	text: string;
	problem?: string;
}

export interface CrewJob {
	id: string;
	agent_id: string;
	prompt: string;
	/** A bit per weekday, Monday first. 0: once, on `date` */
	days: number;
	time: string;
	date: string;
	active: boolean;
	next_run: string | null;
	last_run: string | null;
	last_error: string;
}

export interface CrewSource {
	url: string;
	title: string;
}

export interface CrewRoster {
	members: CrewMember[];
	agents: ChannelAgent[];
	active: AgentRun[];
	notes: NoteCounts;
}

export interface CrewReaction {
	key: string;
	user_id: string;
	/** What the server calls it, where only the two may know what it is */
	mark?: string;
}

/** Why an attachment is no longer there: the channel did not keep it any longer, or somebody has taken it out */
export type GoneWhy = 'expired' | 'removed';

export interface CrewImage {
	id: string;
	mime: string;
	width: number;
	height: number;
	size: number;
	gone?: GoneWhy;
	/** Encrypted between two people: opens what the server has under this id, see enclosures.ts */
	key?: string;
}

export interface CrewReply {
	id: number;
	/** Name its device has given it. Missing in copies from before, like the author. */
	client_id?: string;
	author_id?: string;
	author_name: string;
	body: string;
	has_images: boolean;
	has_files?: boolean;
	/** The file is a voice message */
	has_voice?: boolean;
	/** The filter has found something in it */
	veiled?: boolean;
	/** Only here, for what somebody is about to answer: an agent has written it and will reply */
	agent?: boolean;
	sealed?: Envelope;
	lock?: Lock;
	/** No message but a conversation that is over */
	call?: CallLine;
}

/** What is left of a conversation, see models/crew_calls.go */
export interface CallLine {
	started_at: string;
	ended_at: string;
	/** Between two people from the moment it was answered. If nobody came, how long somebody has waited. */
	seconds: number;
	/** Somebody else has come in */
	answered: boolean;
	/** Whoever came first at the top. Not all of them if there were many, `count` says how many. */
	people: CrewPerson[];
	count: number;
}

export type SystemLine = 'joined' | 'left' | 'removed' | 'public' | 'private' | 'history' | 'moderated' | 'own_key' | 'no_key' | 'sealed';
/** Lines that go on with the name of an agent */
export type AgentLine = 'agent_in' | 'agent_out';

export interface CrewMessage {
	id: number;
	channel_id: string;
	author_id: string;
	/** Empty if the account does not exist any more */
	author_name: string;
	author_kind: 'user' | 'system' | 'agent';
	/** Picture of an agent when it wrote this */
	author_avatar?: string;
	/** Web pages an agent has read for it */
	sources?: CrewSource[];
	/** What an agent has kept or used for it */
	notes?: CrewNote[];
	/** Said to an agent and written down by a model */
	spoken?: boolean;
	client_id: string;
	body: string;
	rev: number;
	created_at: string;
	edited_at: string | null;
	deleted?: boolean;
	reply?: CrewReply;
	/** Answers something that is deleted or that this account may not read */
	reply_gone?: boolean;
	/** The filter has found something in it. Whether that hides it is up to the reader, see lib/crew/filter.ts. */
	veiled?: boolean;
	reactions: CrewReaction[];
	images: CrewImage[];
	files?: CrewFile[];
	/** Between two people with keys: the text as it was sent. This device has opened it into `body`, or says in `lock` why not. */
	sealed?: Envelope;
	lock?: Lock;
	/** What the text says about its attachments, word for word as its author has written it */
	enclosed?: string;
	/** It has an attachment the text says nothing about */
	extra?: boolean;
	/** Readable, in a conversation that is encrypted by now */
	readable?: boolean;
	/** … and it came after that had begun */
	exposed?: boolean;
	/** Written with new keys of the other person nobody here has agreed to yet */
	unsure?: boolean;
	/** Written with keys one of the two has replaced since */
	former?: boolean;
	/** … and it came when there were new ones already */
	late?: boolean;
	/** When its author says it was written, if that is far from what the server says */
	written?: number;
	/** The same for any message, for changing it again. `first` is when it was new, if it was changed since. */
	at?: number;
	first?: number;
	/** Only in a line of the system about a conversation, see callIn */
	call?: CallLine;
	/** What came with it if it cannot be opened: not to be shown, but needed for the next try */
	held?: Pick<CrewMessage, 'client_id' | 'reply' | 'reactions' | 'images' | 'files'>;
}

/** An encrypted text for the search on this device */
export interface SealedLine {
	id: number;
	author_id: string;
	author_name: string;
	client_id: string;
	created_at: string;
	sealed: Envelope;
}

/** An attachment that is not shown as a picture */
export interface CrewFile {
	id: string;
	name: string;
	/** Either a PDF, the server has looked inside, or nothing in particular */
	mime: string;
	size: number;
	gone?: GoneWhy;
	/** Only voice messages have a length, see recording.ts */
	length_ms?: number;
	wave?: string;
	/** The server has only something encrypted under this id. This device says what it is, and `key` opens it. */
	sealed?: boolean;
	key?: string;
}

/** An attachment in a list, away from its message */
export interface StoredFile {
	id: string;
	channel_id: string;
	message_id: number;
	uploader_id: string;
	uploader_name: string;
	/** Empty for a picture */
	name: string;
	mime: string;
	width: number;
	height: number;
	size: number;
	created_at: string;
	/** Not in a channel this account has left: it may only be deleted then */
	readable: boolean;
	length_ms?: number;
	wave?: string;
	/** Encrypted: what it is stands in the text it came with, `letter` */
	sealed?: boolean;
	author_id?: string;
	client_id?: string;
	letter?: Envelope;
	/** This device has opened it */
	key?: string;
	/** … and says that its message has no text */
	wordless?: boolean;
	lock?: Lock;
}

export interface StoredFiles {
	files: StoredFile[];
	more: boolean;
}

export interface Amount {
	count: number;
	size: number;
}

/** What a channel has, and how much of it is older than so many days */
export interface Kept extends Amount {
	older: Record<string, Amount>;
}

export interface CrewPage {
	messages: CrewMessage[];
	rev: number;
	more_before: boolean;
	more_after: boolean;
}

export interface CrewChanges {
	messages: CrewMessage[];
	rev: number;
	reset: boolean;
}

/** What everybody on a server with an account of its own may know */
export interface ServerAiFacts {
	/** What its agents work with unless they were given something else */
	usual: ModelFacts | null;
	/** What there is to choose from for a channel */
	models: ModelFacts[];
	/** Whether members may bring agents of their own along */
	guests: boolean;
}

export interface CrewState {
	me: CrewMe;
	servers: CrewServer[];
	invitations: CrewInvitation[];
	requests: CrewRequest[];
	sent_requests: SentRequest[];
	/** People this account does not want to hear from */
	blocked: CrewPerson[];
	filter?: CrewFilter;
	/** Others see when this account is writing, and it sees that of them. Missing in copies from before. */
	typing?: boolean;
	/** Between two people each sees how far the other one has read. Missing in copies from before. */
	receipts?: boolean;
	/** This account may set up keys for encrypted conversations */
	encryption?: boolean;
	/** Agents may read what this account writes, see lib/aiConsent.ts */
	ai_agreed?: boolean;
	/** What this account has reported and what was done because of it, and how much of that it has not seen */
	reports?: number;
	report_news?: number;
	/** For the superadmin: reports that wait for a decision */
	open_reports?: number;
	channels: CrewChannel[];
	/** Whether the server can store images */
	images: boolean;
	agents: CrewAgent[];
	/** Models owners of channels may choose from */
	models: ModelFacts[];
	/** What this account may spend on agents in a day, in dollars */
	daily_usd?: number;
	/** How many agents of their own somebody may have */
	agents_per_user?: number;
	/** Servers that have an OpenRouter account of their own, by their id */
	server_ai?: Record<string, ServerAiFacts>;
	/** Who talks where, per channel */
	voice?: Record<string, VoicePerson[]>;
	/** … and how long those conversations have been going on, in milliseconds */
	voice_ages?: Record<string, number>;
}

export interface CrewHit {
	id: number;
	channel_id: string;
	author_name: string;
	body: string;
	/** Name of an attachment that was found */
	file?: string;
	created_at: string;
	veiled?: boolean;
}

/** What went wrong in the languages besides German: it goes to everybody in the channel at once. live.ts picks ours. */
export type Problems = Readonly<Record<string, string>>;

export type CrewEvent =
	| { t: 'ready' }
	| VoiceEvent
	| { t: 'sync'; channel?: string; server?: string }
	| { t: 'gone'; channel: string }
	| { t: 'read'; channel: string; read_id: number }
	/** The other person of a conversation has read up to there */
	| { t: 'seen'; channel: string; read_id: number }
	/** The keys of an account are others now, its own ones or those of somebody it writes to */
	| { t: 'keys'; user: string }
	/** Somebody is writing or records a voice message, or has stopped without sending anything */
	| { t: 'typing'; channel: string; user: string; name: string; on: boolean; voice?: boolean }
	| ({ t: 'agent'; channel: string; run: string; agent: string; label?: string; avatar?: string; at?: number; text?: string; problem?: string; problems?: Problems } & {
			state: 'waiting' | 'writing' | 'done' | 'failed' | 'stopped';
	  })
	| { t: 'message'; channel: string; rev: number; message?: CrewMessage };

/** Reactions on offer. The keys are what the server knows, see crewReactions in models/crew.go. */
export const REACTIONS: Readonly<Record<string, { emoji: string; name: string }>> = {
	thumb: { emoji: '👍', name: t`Daumen hoch` },
	heart: { emoji: '❤️', name: t`Herz` },
	laugh: { emoji: '😂', name: t`Lachen` },
	party: { emoji: '🎉', name: t`Feiern` },
	wow: { emoji: '😮', name: t`Staunen` },
	sad: { emoji: '😢', name: t`Traurig` },
	eyes: { emoji: '👀', name: t`Schaue ich mir an` },
	check: { emoji: '✅', name: t`Erledigt` },
	cross: { emoji: '❌', name: t`Nein` },
	fire: { emoji: '🔥', name: t`Feuer` },
	thanks: { emoji: '🙏', name: t`Danke` },
	think: { emoji: '🤔', name: t`Nachdenklich` }
};
