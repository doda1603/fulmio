import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrewChannel } from '$lib/crew/types';
import type { Waiting } from '$lib/pwa/notices';
import { createNotices, waitingIn, type NoticeSource } from './notices';

const channel = (id: string, more: Partial<CrewChannel> = {}) => ({ id, kind: 'text', notify: 'all', unread: 0, mentions: 0, closed: false, ...more }) as CrewChannel;
type View = ReturnType<NoticeSource['getView']>;
const state = (more: Partial<View> = {}): View => ({ status: 'ready', channels: [], invitations: [], requests: [], voices: {}, openId: null, ...more });

describe('waitingIn', () => {
	it('counts what is meant for this person, like the server', () => {
		const view = state({
			channels: [channel('d', { kind: 'direct', unread: 3 }), channel('m', { unread: 9, mentions: 2 }), channel('c', { unread: 5 }), channel('q', { notify: 'none', unread: 4, mentions: 4 }), channel('x', { kind: 'direct', unread: 1, closed: true }), channel('r')],
			invitations: [{ server_id: 's' }] as unknown as View['invitations'],
			requests: [{ from_id: 'u' }] as unknown as View['requests'],
			voices: { m: [{ user_id: 'ben' }], c: [{ user_id: 'anna' }], r: [] } as unknown as View['voices']
		});
		expect(waitingIn(view, 'anna')).toEqual({ count: 3 + 2 + 2, tags: ['crew-d', 'crew-voice-m', 'crew-m', 'crew-c', 'crew-invitation-s', 'crew-request-u'] });
	});
});

/** The messages on the screen of a device */
function screen() {
	let clock = 0;
	const open: Notification[] = [];
	const show = (tag: string) => {
		const at = ++clock;
		const same = open.findIndex((n) => n.tag === tag);
		const notice = { tag, data: { at }, close: () => void open.splice(open.indexOf(notice), 1) } as unknown as Notification;
		if (same >= 0) open.splice(same, 1, notice);
		else open.push(notice);
	};
	return { show, open, tags: () => open.map((n) => n.tag) };
}

function setup(answer: Waiting | null = { count: 0, tags: [] }) {
	const { show, open, tags } = screen();
	const badge = vi.fn();
	const deps = { ask: vi.fn(async () => answer), shown: async () => [...open], badge };
	return { show, tags, badge, deps, notices: createNotices(deps) };
}

let settle: () => Promise<void>;
beforeEach(() => {
	settle = () => new Promise((resolve) => setTimeout(resolve));
});

describe('refresh', () => {
	it('closes what has been read on another device', async () => {
		const { notices, show, tags, badge } = setup({ count: 2, tags: ['crew-2'] });
		['crew-1', 'crew-2', 'crew-voice-1', 'warning-7'].forEach(show);
		await notices.refresh();
		expect(tags()).toEqual(['crew-2', 'warning-7']);
		expect(badge).toHaveBeenCalledWith(2);
	});

	it('leaves alone what comes in while the server counts', async () => {
		const { notices, show, tags, deps } = setup();
		show('crew-1');
		deps.ask.mockImplementation(async () => {
			show('crew-1');
			show('crew-2');
			return { count: 0, tags: [] };
		});
		await notices.refresh();
		expect(tags()).toEqual(['crew-1', 'crew-2']);
	});

	it('changes nothing without an answer', async () => {
		const { notices, show, tags, badge } = setup(null);
		show('crew-1');
		await notices.refresh();
		expect(tags()).toEqual(['crew-1']);
		expect(badge).not.toHaveBeenCalled();
	});
});

describe('follow', () => {
	function crew(first: View) {
		let view = first;
		const listeners = new Set<() => void>();
		return {
			getView: () => view,
			subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
			set: (more: Partial<View>) => {
				view = { ...view, ...more };
				for (const listener of listeners) listener();
			}
		};
	}

	it('takes a message away as soon as its channel is read', async () => {
		const { notices, show, tags, badge } = setup();
		const session = crew(state());
		notices.follow(session, 'anna');
		session.set({ channels: [channel('1', { unread: 2, mentions: 1 }), channel('2', { unread: 1 })] });
		['crew-1', 'crew-2', 'crew-3'].forEach(show);
		session.set({ channels: [channel('1'), channel('2', { unread: 1 })] });
		await settle();
		// Of the third the page has not heard yet: it may be newer than what it knows
		expect(tags()).toEqual(['crew-2', 'crew-3']);
		expect(badge.mock.calls).toEqual([[1], [0]]);
	});

	it('does not believe what the device only remembers', () => {
		const { notices, badge } = setup();
		const session = crew(state({ status: 'loading' }));
		notices.follow(session, 'anna');
		session.set({ channels: [channel('1', { kind: 'direct', unread: 5 })] });
		expect(badge).not.toHaveBeenCalled();
		session.set({ status: 'ready', channels: [channel('1', { kind: 'direct', unread: 1 })] });
		expect(badge).toHaveBeenCalledWith(1);
	});

	it('takes away the call that is over and the yes that has been seen', async () => {
		const { notices, show, tags } = setup();
		const session = crew(state());
		notices.follow(session, 'anna');
		session.set({ channels: [channel('1')], voices: { 1: [{ user_id: 'ben' }] } as unknown as View['voices'] });
		['crew-voice-1', 'crew-accepted-1', 'crew-accepted-2'].forEach(show);
		session.set({ voices: {} });
		session.set({ openId: '1' });
		await settle();
		expect(tags()).toEqual(['crew-accepted-2']);
	});

	it('stops when Crew ends', () => {
		const { notices, badge } = setup();
		const session = crew(state());
		notices.follow(session, 'anna')();
		session.set({ channels: [channel('1', { kind: 'direct', unread: 1 })] });
		expect(badge).not.toHaveBeenCalled();
	});
});

it('leaves nothing behind when signing out', async () => {
	const { notices, show, tags, badge } = setup();
	['crew-1', 'warning-7'].forEach(show);
	await notices.clear();
	expect(tags()).toEqual([]);
	expect(badge).toHaveBeenCalledWith(0);
});
