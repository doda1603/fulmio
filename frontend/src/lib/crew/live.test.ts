import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectLive, inOurLanguage, retryDelay } from './live';

class FakeSocket {
	static all: FakeSocket[] = [];
	sent: string[] = [];
	closed = false;
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: string }) => void) | null = null;
	onclose: ((event: { code: number }) => void) | null = null;
	onerror: (() => void) | null = null;
	constructor() {
		FakeSocket.all.push(this);
	}
	send(data: string) {
		this.sent.push(data);
	}
	close() {
		this.closed = true;
	}
	ready() {
		this.onopen?.();
		this.onmessage?.({ data: '{"t":"ready"}' });
	}
}

const last = () => FakeSocket.all.at(-1)!;

function setup() {
	const status: string[] = [];
	const events: string[] = [];
	const denied = vi.fn();
	const live = connectLive({
		url: 'ws://test', token: () => 'geheim', onEvent: (e) => events.push(e.t), onStatus: (s) => status.push(s), onDenied: denied,
		open: () => new FakeSocket() as unknown as WebSocket, random: () => 1
	});
	return { live, status, events, denied };
}

describe('Live-Verbindung', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		FakeSocket.all = [];
	});
	afterEach(() => vi.useRealTimers());

	it('meldet sich mit der ersten Nachricht an, nicht in der Adresse', () => {
		const { status, live } = setup();
		last().ready();
		expect(JSON.parse(last().sent[0])).toEqual({ t: 'auth', token: 'geheim' });
		expect(status).toEqual(['connecting', 'on']);
		live.stop();
		expect(last().closed).toBe(true);
	});

	it('kommt nach einem Abbruch zurück und meldet sich wieder an', () => {
		const { live, events } = setup();
		last().ready();
		last().onclose?.({ code: 1001 });
		expect(FakeSocket.all).toHaveLength(1);
		vi.advanceTimersByTime(retryDelay(0, 1));
		expect(FakeSocket.all).toHaveLength(2);
		last().ready();
		expect(last().sent.map((s) => JSON.parse(s).t)).toEqual(['auth']);
		expect(events).toEqual(['ready', 'ready']);
		live.stop();
	});

	it('versucht es nicht weiter, wenn der Server das Konto ablehnt', () => {
		const { denied, status } = setup();
		last().onclose?.({ code: 4401 });
		vi.advanceTimersByTime(120_000);
		window.dispatchEvent(new Event('online'));
		expect(FakeSocket.all).toHaveLength(1);
		expect(denied).toHaveBeenCalledOnce();
		expect(status.at(-1)).toBe('off');
	});

	it('verbindet sofort neu, wenn das Netz zurück ist, und nie doppelt', () => {
		const { live } = setup();
		last().ready();
		window.dispatchEvent(new Event('online'));
		expect(FakeSocket.all).toHaveLength(2);
		expect(FakeSocket.all[0].closed).toBe(true);
		live.stop();
		window.dispatchEvent(new Event('online'));
		vi.advanceTimersByTime(120_000);
		expect(FakeSocket.all).toHaveLength(2);
	});

	it('nimmt den Hinweis in der eigenen Sprache, sonst den deutschen', () => {
		const event = { t: 'agent', channel: 'c', run: 'r', agent: 'a', state: 'failed', problem: 'Pause.', problems: { en: 'A break.' } } as const;
		expect(inOurLanguage(event, 'en')).toMatchObject({ problem: 'A break.' });
		expect(inOurLanguage(event, 'de')).toBe(event);
		expect(inOurLanguage({ ...event, problems: undefined }, 'en')).toMatchObject({ problem: 'Pause.' });
		expect(inOurLanguage({ t: 'ready' }, 'en')).toEqual({ t: 'ready' });
	});

	it('wartet mit jedem Versuch länger, aber nie ewig', () => {
		expect([0, 1, 2, 10].map((n) => retryDelay(n, 1))).toEqual([500, 1000, 2000, 20_000]);
		expect(retryDelay(0, 0)).toBe(300);
	});
});
