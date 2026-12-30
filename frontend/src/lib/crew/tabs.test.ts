import { describe, expect, it } from 'vitest';
import { HOME } from './servers';
import { NO_SERVER, placeFrom, serverFor, tabNews, tabOf, YOU } from './tabs';
import type { CrewChannel } from './types';

const servers = [{ id: 's1' }, { id: 's2' }];
const channel = (part: Partial<CrewChannel>) => ({ id: 'c', kind: 'text', server_id: 's1', notify: 'all', unread: 0, mentions: 0, ...part }) as CrewChannel;

describe('Tabs am Handy', () => {
	it('ordnet jeden Ort einem Tab zu', () => {
		expect([HOME, 's1', NO_SERVER, YOU].map(tabOf)).toEqual(['chats', 'servers', 'servers', 'you']);
	});

	it('bleibt, wo jemand hingegangen ist, sonst beim offenen Kanal', () => {
		const at = (picked?: string, home?: string, tabs = true, list = servers) => placeFrom({ picked, home, servers: list, tabs });
		expect(at('s2', HOME)).toBe('s2');
		expect(at(undefined, HOME)).toBe(HOME);
		expect(at(YOU, 's2')).toBe(YOU);
		expect(at('verlassen', 's2')).toBe('s2');
		expect(at('verlassen')).toBe('s1');
		expect(at(undefined, undefined, true, [])).toBe(HOME);
	});

	it('geht gedreht oder am Computer zurück zum Kanal, dort gibt es „Du“ nicht als Ort', () => {
		expect(placeFrom({ picked: YOU, home: HOME, servers, tabs: false })).toBe(HOME);
		expect(placeFrom({ picked: NO_SERVER, home: undefined, servers: [], tabs: false })).toBe(HOME);
	});

	it('öffnet den zuletzt besuchten Server und sagt sonst, dass es keinen gibt', () => {
		expect(serverFor('s2', servers)).toBe('s2');
		expect(serverFor('verlassen', servers)).toBe('s1');
		expect(serverFor('s1', [])).toBe(NO_SERVER);
		expect(placeFrom({ picked: NO_SERVER, home: undefined, servers: [], tabs: true })).toBe(NO_SERVER);
		// The first one has just been made
		expect(placeFrom({ picked: NO_SERVER, home: undefined, servers, tabs: true })).toBe('s1');
	});

	it('zählt hinter jedem Tab nur, was dorthin gehört', () => {
		const news = tabNews({
			channels: [channel({ kind: 'direct', server_id: '', unread: 2 }), channel({ unread: 9, mentions: 1 }), channel({ server_id: 's2', unread: 4 }), channel({ server_id: 's2', unread: 3, mentions: 3, notify: 'none' })],
			invitations: [{} as never],
			requests: [{} as never, {} as never],
			reportNews: 1,
			openReports: 2
		});
		expect(news).toEqual({ chats: { unread: true, hot: 5 }, servers: { unread: true, hot: 1 }, you: { unread: false, hot: 3 } });
	});
});
