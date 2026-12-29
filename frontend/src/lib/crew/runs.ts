import type { AgentRun, CrewEvent } from './types';

export type AgentEvent = Extract<CrewEvent, { t: 'agent' }>;

/**
 * What an agent at work looks like after an event. Pieces of the answer carry their position:
 * if one is missing, the text stays as it is until the finished message arrives.
 */
export function applyRun(runs: readonly AgentRun[], event: AgentEvent): readonly AgentRun[] {
	const known = runs.find((r) => r.run === event.run);
	if (event.state === 'done' || event.state === 'stopped' || (event.state === 'failed' && !event.problem)) {
		return known ? runs.filter((r) => r !== known) : runs;
	}
	const base: AgentRun = known ?? { run: event.run, agent: event.agent, label: '', avatar: '', state: 'waiting', text: '' };
	const next: AgentRun = { ...base, label: event.label ?? base.label, avatar: event.avatar ?? base.avatar, state: event.state, problem: event.problem };
	if (event.state === 'writing' && (event.at ?? 0) === base.text.length) next.text = base.text + (event.text ?? '');
	// Text that began before this device listened
	if (event.state === 'writing' && next.text === '') next.state = 'waiting';
	return known ? runs.map((r) => (r === known ? next : r)) : [...runs, next];
}
