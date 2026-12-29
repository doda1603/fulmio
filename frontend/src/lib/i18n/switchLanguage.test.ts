import { beforeEach, describe, expect, it, vi } from 'vitest';
import { holdUpdate } from '../pwa/appUpdate';

const reload = vi.fn();
vi.stubGlobal('location', { ...window.location, reload });
const { followAccountLanguage, switchLanguage, takeAccountLanguage } = await import('./switchLanguage');

const touched = (hasBeenActive: boolean) => Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive }, configurable: true });

beforeEach(() => {
	reload.mockClear();
	localStorage.clear();
});

describe('switchLanguage', () => {
	it('stores the language and loads the page anew', () => {
		expect(switchLanguage('en')).toBe('now');
		expect(localStorage.getItem('language')).toBe('en');
		expect(reload).toHaveBeenCalledOnce();
	});

	it('waits for a running call', () => {
		const release = holdUpdate();
		expect(switchLanguage('en')).toBe('waiting');
		expect(reload).not.toHaveBeenCalled();
		release();
		expect(reload).toHaveBeenCalledOnce();
	});

	it('does nothing any more once somebody goes back to the language on screen', () => {
		const release = holdUpdate();
		switchLanguage('en');
		expect(switchLanguage('de')).toBe('now');
		release();
		expect(reload).not.toHaveBeenCalled();
		expect(localStorage.getItem('language')).toBe('de');
	});

	it('does not reload in circles if the device keeps nothing', () => {
		const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('full', 'QuotaExceededError');
		});
		expect(switchLanguage('en')).toBe('failed');
		expect(takeAccountLanguage('en')).toBe(false);
		set.mockRestore();
		expect(reload).not.toHaveBeenCalled();
	});
});

describe('the language of the account', () => {
	it('comes along when signing in, but an older server names none', () => {
		expect(takeAccountLanguage(undefined)).toBe(false);
		expect(takeAccountLanguage('de')).toBe(false);
		expect(takeAccountLanguage('en')).toBe(true);
	});

	it('stays on the device after signing out, but never replaces what was chosen here', () => {
		followAccountLanguage('de');
		expect(localStorage.getItem('language')).toBe('de');
		localStorage.setItem('language', 'en');
		followAccountLanguage('de');
		expect(takeAccountLanguage('de')).toBe(false);
		expect(localStorage.getItem('language')).toBe('en');
	});

	it('follows a change on another device at once only while nobody has touched the page', () => {
		touched(true);
		followAccountLanguage('en');
		expect(reload).not.toHaveBeenCalled();
		expect(localStorage.getItem('language')).toBe('en');
		touched(false);
		followAccountLanguage('en');
		expect(reload).toHaveBeenCalledOnce();
	});
});
