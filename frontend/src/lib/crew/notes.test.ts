import { describe, expect, it } from 'vitest';
import { agentsAt, agentsInReach, noteLabel, originOf } from './notes';
import type { CrewAgent, ServerAiFacts } from './types';

describe('Notizen der Agenten', () => {
	it('sagt, von wem etwas stammt', () => {
		expect(originOf({ by_name: 'ben', agent_name: 'Assistent', created_at: '2026-12-27T10:00:00Z' })).toBe('Von ben, notiert von Assistent, 27. Dezember 2026');
		expect(originOf({ by_name: '', agent_name: '', updated_at: '2026-12-27T10:00:00Z' })).toBe('27. Dezember 2026');
		expect(originOf({ by_name: 'ben', agent_name: '' })).toBe('Von ben');
	});

	it('zeigt unter der Nachricht, was der Agent getan hat', () => {
		expect(noteLabel({ kind: 'remembered', text: 'Müll dienstags' })).toMatchObject({ text: 'Gemerkt: Müll dienstags', sheet: 'memory' });
		expect(noteLabel({ kind: 'proposed', text: 'Grillen' })).toMatchObject({ text: 'Skill vorgeschlagen: Grillen', sheet: 'skills' });
		expect(noteLabel({ kind: 'skill', text: 'Grillen' }).sheet).toBe('skills');
	});

	it('bietet fremde Agenten nur dort an, wo sie hingehören', () => {
		const agent = (id: string, owner_id: string) => ({ id, owner_id }) as CrewAgent;
		const agents = [agent('alle', ''), agent('meiner', 'ich'), agent('fremd', 'ben'), agent('hier', 'eva')];
		expect(agentsInReach(agents, new Set(['hier']), 'ich').map((a) => a.id)).toEqual(['alle', 'meiner', 'hier']);
	});
});

describe('Agenten je Server', () => {
	const agent = (id: string, name: string, part: Partial<CrewAgent> = {}) => ({ id, name, owner_id: '', ...part }) as CrewAgent;
	const all = [
		agent('a', 'Assistent'), agent('sa', 'Assistent', { server_id: 's1' }), agent('sz', 'Zeugwart', { server_id: 's1' }), agent('fremd', 'Koch', { server_id: 's2' }),
		agent('meiner', 'Rezepte', { owner_id: 'ich' }), agent('gleich', 'zeugwart', { owner_id: 'ben' })
	];
	const own = (guests: boolean): ServerAiFacts => ({ usual: null, models: [], guests });
	const at = (server: string, guests = true) => agentsAt(all, server, { s1: own(guests), s2: own(guests) }).map((a) => a.id);

	it('gibt es nur dort, sein Name geht vor', () => {
		expect(at('s1')).toEqual(['sa', 'sz', 'meiner']);
		expect(at('s2')).toEqual(['fremd', 'meiner', 'gleich']);
	});

	it('lässt die von Mitgliedern weg, wenn der Besitzer es will', () => {
		expect(at('s1', false)).toEqual(['sa', 'sz']);
	});

	it('nimmt sonst überall die des Betreibers, auch zu zweit', () => {
		expect(at('s3')).toEqual(['a', 'meiner', 'gleich']);
		expect(at('')).toEqual(['a', 'meiner', 'gleich']);
	});
});
