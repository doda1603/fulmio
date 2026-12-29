import { describe, expect, it } from 'vitest';
import { notificationOf, ownPath, pickPage } from './pushWorker';

describe('notificationOf', () => {
	it('takes over what the server says', () => {
		const { title, options } = notificationOf(JSON.stringify({ title: 'Anna', body: 'Hallo', url: '/crew?c=1', tag: 'crew-1', data: { test: 'm' } }));
		expect(title).toBe('Anna');
		expect(options).toMatchObject({ body: 'Hallo', tag: 'crew-1', renotify: true, badge: '/badge-96.png', data: { url: '/crew?c=1', test: 'm' } });
	});

	it('rings again only with a tag, browsers refuse it without', () => {
		expect(notificationOf('{"title":"a"}').options).not.toHaveProperty('renotify');
	});

	it.each([[null], [''], ['kein JSON'], ['null'], ['[]'], ['{"title":7,"tag":{}}']])('always has something to show: %s', (raw) => {
		const { title, options } = notificationOf(raw);
		expect(title).toBe('Fulmio');
		expect(options.body).toBeTruthy();
		expect(options.data.url).toBe('/');
	});

	it('knows the number and what still waits only if the server says so', () => {
		expect(notificationOf('{"title":"Regen"}')).toMatchObject({ count: null, waiting: null });
		expect(notificationOf('{"title":"a","app_badge":0,"waiting":[]}')).toMatchObject({ count: 0, waiting: [] });
		expect(notificationOf('{"title":"a","app_badge":3,"waiting":["crew-1",7]}')).toMatchObject({ count: 3, waiting: ['crew-1'] });
		expect(notificationOf('{"title":"a","app_badge":"viele","waiting":"crew-1"}')).toMatchObject({ count: null, waiting: null });
	});

	it('extra data does not replace the address', () => {
		expect(notificationOf('{"url":"/crew","data":{"url":"https://boese.example"}}').options.data.url).toBe('/crew');
	});
});

describe('ownPath', () => {
	it.each([['/crew?c=1', '/crew?c=1'], ['//boese.example', '/'], ['/\\boese.example', '/'], ['https://boese.example', '/'], ['javascript:alert(1)', '/'], [undefined, '/']])('%s → %s', (url, path) => {
		expect(ownPath(url)).toBe(path);
	});
});

describe('pickPage', () => {
	const page = (url: string, focused = false, visible = focused) => ({ url: `https://app.example${url}`, focused, visibilityState: visible ? ('visible' as const) : ('hidden' as const) });

	it('goes where the call is running before it opens a second Crew', () => {
		const crew = page('/crew?c=2');
		expect(pickPage([page('/wetter', true), crew], '/crew?c=1')).toBe(crew);
	});

	it('prefers the very channel', () => {
		const right = page('/crew?c=1');
		expect(pickPage([page('/crew?c=2', true), right], '/crew?c=1')).toBe(right);
	});

	it('else the page somebody looks at', () => {
		const seen = page('/wetter', false, true);
		expect(pickPage([page('/a'), seen, page('/b')], '/crew?c=1')).toBe(seen);
		expect(pickPage([], '/crew')).toBeUndefined();
	});
});
