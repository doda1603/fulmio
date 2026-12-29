import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import type { IconName } from '../icons/glyphs';
import type { CrewAgent, CrewNote, ServerAiFacts } from './types';

/** Limits of models/crew_notes.go */
export const MAX_MEMORY = 300;
export const MAX_SKILL_NAME = 40;
export const MAX_SKILL_NOTE = 200;
export const MAX_SKILL_BODY = 4000;

const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' });

/** Where a note or a skill comes from: person, agent that wrote it down, day. */
export function originOf(entry: { by_name: string; agent_name: string; created_at?: string; updated_at?: string }): string {
	const at = entry.created_at ?? entry.updated_at;
	const who = [entry.by_name && t`von ${entry.by_name}`, entry.agent_name && t`notiert von ${entry.agent_name}`, at && day.format(new Date(at))].filter(Boolean).join(', ');
	return who.charAt(0).toUpperCase() + who.slice(1);
}

/** The line below a message of an agent: what it has kept or used. Written by the server, not by the model. */
export function noteLabel(note: CrewNote): { text: string; icon: IconName; sheet: 'memory' | 'skills' } {
	switch (note.kind) {
		case 'remembered':
			return { text: t`Gemerkt: ${note.text}`, icon: 'brain', sheet: 'memory' };
		case 'forgot':
			return { text: t`Vergessen: ${note.text}`, icon: 'eraser', sheet: 'memory' };
		case 'proposed':
			return { text: t`Skill vorgeschlagen: ${note.text}`, icon: 'toolbox', sheet: 'skills' };
		default:
			return { text: t`Nach Skill: ${note.text}`, icon: 'toolbox', sheet: 'skills' };
	}
}

/**
 * Agents there are on a server. With an OpenRouter account of its own it has its own, and those of
 * members if its owner allows it; a name of the server goes first, so that @ is clear. Everywhere
 * else it is what the superadmin offers. The server decides the same way (crewWorksOn).
 */
export function agentsAt(agents: readonly CrewAgent[], serverId: string, ai: Readonly<Record<string, ServerAiFacts>>): CrewAgent[] {
	const own = ai[serverId];
	if (!own) return agents.filter((a) => !a.server_id);
	const ours = agents.filter((a) => a.server_id === serverId);
	const names = new Set(ours.map((a) => a.name.toLowerCase()));
	return [...ours, ...agents.filter((a) => own.guests && !a.server_id && !!a.owner_id && !names.has(a.name.toLowerCase()))];
}

/** Agents somebody can call in a channel: those for everybody, their own, and those that belong to it. */
export function agentsInReach(agents: readonly CrewAgent[], here: ReadonlySet<string>, me: string): CrewAgent[] {
	return agents.filter((a) => !a.owner_id || a.owner_id === me || here.has(a.id));
}
