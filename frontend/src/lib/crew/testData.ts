import type { CrewMessage } from './types';

/** For the tests */
export function message(id: number, part: Partial<CrewMessage> = {}): CrewMessage {
	return {
		id, channel_id: 'c1', author_id: 'anna', author_name: 'Anna', author_kind: 'user', client_id: `client-${id}`, body: `Nachricht ${id}`,
		rev: id, created_at: new Date(2026, 11, 27, 12, 0, id).toISOString(), edited_at: null, reactions: [], images: [], ...part
	};
}

