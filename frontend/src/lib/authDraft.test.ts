import { beforeEach, expect, it } from 'vitest';
import { forgetDraft, isDraftView, keepDraft, readDraft } from './authDraft';

beforeEach(() => sessionStorage.clear());

it('brings back the view and the username once', () => {
	keepDraft({ view: 'register', username: 'anna' });
	expect(readDraft('login')).toEqual({ view: 'register', username: 'anna' });
	forgetDraft();
	expect(readDraft('login')).toEqual({ view: 'login', username: '' });
});

it('starts anew if there is nothing usable', () => {
	sessionStorage.setItem('auth_draft', '{"view":"done","username":5}');
	expect(readDraft('login')).toEqual({ view: 'login', username: '' });
	sessionStorage.setItem('auth_draft', 'broken');
	expect(readDraft('login')).toEqual({ view: 'login', username: '' });
	expect(isDraftView('modules')).toBe(false);
});

it('begins where it is told to on a new device, but keeps what was open', () => {
	expect(readDraft('welcome')).toEqual({ view: 'welcome', username: '' });
	keepDraft({ view: 'login', username: '' });
	expect(readDraft('welcome').view).toBe('login');
});
