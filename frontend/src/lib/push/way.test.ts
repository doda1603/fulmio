import { describe, expect, it } from 'vitest';
import { browserOf, deviceName, homeScreenSteps, hurdleOf, silentHints, unblockSteps, wayFor, type PushEnvironment } from './way';

const UA = {
	chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
	edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0',
	firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:148.0) Gecko/20100101 Firefox/148.0',
	safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15',
	iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
	iphoneApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
	iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0 Mobile/15E148 Safari/604.1',
	android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
	samsung: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36'
};
const env = (change: Partial<PushEnvironment> = {}): PushEnvironment => ({ supported: true, permission: 'default', standalone: false, app: false, platform: 'desktop', browser: 'chrome', mac: true, ...change });

describe('wayFor', () => {
	it('promises nothing in an app built without push', () => {
		expect(wayFor(env({ platform: 'ios', standalone: true, app: true, supported: false }), false)).toBe('app');
		expect(hurdleOf('app')).toContain('keine Meldungen');
	});
	it.each(['android', 'ios'] as const)('goes by the same steps in the app for %s as in a browser', (platform) => {
		const app = { platform, standalone: true, app: true } as const;
		expect(wayFor(env(app), false)).toBe('off');
		expect(wayFor(env({ ...app, permission: 'denied' }), true)).toBe('blocked');
		expect(wayFor(env({ ...app, permission: 'granted' }), true)).toBe('on');
	});
	it('sends an iPhone in the browser to the home screen, whatever else is true', () => {
		expect(wayFor(env({ platform: 'ios', supported: false }), false)).toBe('install');
		expect(wayFor(env({ platform: 'ios', standalone: true }), false)).toBe('off');
	});
	it('is on only with permission and subscription', () => {
		expect(wayFor(env({ permission: 'granted' }), true)).toBe('on');
		expect(wayFor(env({ permission: 'granted' }), false)).toBe('off');
		expect(wayFor(env({ permission: 'default' }), true)).toBe('off');
		expect(wayFor(env({ permission: 'denied' }), true)).toBe('blocked');
		expect(wayFor(env({ supported: false }), false)).toBe('unsupported');
	});
});

it('knows the browser although most call themselves Safari', () => {
	expect(Object.values(UA).map(browserOf)).toEqual(['chrome', 'edge', 'firefox', 'safari', 'safari', 'safari', 'chrome', 'chrome', 'samsung']);
});

it('names other devices so that one recognises them', () => {
	expect(Object.values(UA).map(deviceName)).toEqual(['Chrome auf dem Mac', 'Edge unter Windows', 'Firefox unter Linux', 'Safari auf dem Mac', 'iPhone', 'iPhone', 'iPhone', 'Chrome unter Android', 'Samsung Internet unter Android']);
	expect(deviceName(null)).toBe('Unbekanntes Gerät');
	expect(deviceName('curl/8')).toBe('Browser');
	expect(deviceName('Mozilla/5.0 (Linux; Android 17; Pixel 9 Build/CP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/145.0.0.0 Mobile Safari/537.36')).toBe('Fulmio unter Android');
});

it('has a way out of a block for everybody', () => {
	const texts = (change: Partial<PushEnvironment>) =>
		unblockSteps(env(change))
			.map((step) => step.text)
			.join(' ');
	expect(texts({ platform: 'ios', standalone: true })).toContain('„Mitteilungen“');
	expect(texts({ platform: 'android', standalone: true })).toContain('App-Info');
	expect(texts({ platform: 'android' })).toContain('„Berechtigungen“');
	expect(texts({ browser: 'safari' })).toContain('„Websites“');
	expect(texts({ browser: 'firefox' })).toContain('Schloss');
	expect(texts({})).toContain('Systemeinstellungen');
	expect(texts({ mac: false })).not.toContain('Systemeinstellungen');
});

it('names the app the system lists', () => {
	expect(silentHints(env({ browser: 'edge', mac: false })).join(' ')).toContain('Microsoft Edge');
	expect(silentHints(env({ standalone: true })).join(' ')).toContain('Fulmio');
	expect(silentHints(env({ platform: 'ios' })).join(' ')).toContain('Fokus');
});

it('does not send Chrome on the iPhone into the menu of Safari', () => {
	expect(homeScreenSteps('safari')[0].text).toContain('Safari');
	expect(homeScreenSteps('chrome')[0].text).not.toContain('Safari');
});
