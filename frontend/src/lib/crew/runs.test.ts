import { describe, expect, it } from 'vitest';
import { applyRun, type AgentEvent } from './runs';
import type { AgentRun } from './types';

const event = (part: Partial<AgentEvent>): AgentEvent => ({ t: 'agent', channel: 'c1', run: 'r1', agent: 'a1', label: 'Assistent', state: 'writing', ...part }) as AgentEvent;
const play = (...events: Partial<AgentEvent>[]) => events.reduce<readonly AgentRun[]>((runs, part) => applyRun(runs, event(part)), []);

describe('Agenten bei der Arbeit', () => {
	it('setzt die Stücke einer Antwort zusammen und räumt am Ende auf', () => {
		const runs = play({ state: 'waiting' }, { text: 'Hal' }, { at: 3, text: 'lo 🎉' }, { at: 8, text: '!' });
		expect(runs).toMatchObject([{ label: 'Assistent', state: 'writing', text: 'Hallo 🎉!' }]);
		expect(applyRun(runs, event({ state: 'done' }))).toEqual([]);
	});

	it('hängt nichts Falsches an, wenn ein Stück fehlt oder doppelt kommt', () => {
		expect(play({ text: 'Hal' }, { at: 9, text: 'spät' }, { at: 0, text: 'Hal' })).toMatchObject([{ text: 'Hal' }]);
		expect(play({ at: 40, text: 'mittendrin' })).toMatchObject([{ state: 'waiting', text: '' }]);
	});

	it('behält eine Absage mit Grund, eine ohne verschwindet', () => {
		expect(play({ state: 'failed', problem: 'Budget aufgebraucht' })).toMatchObject([{ state: 'failed', problem: 'Budget aufgebraucht' }]);
		expect(play({ state: 'waiting' }, { state: 'failed' })).toEqual([]);
		expect(play({ state: 'waiting' }, { run: 'r2', state: 'waiting' }, { state: 'stopped' })).toMatchObject([{ run: 'r2' }]);
	});
});
