import { beforeEach, expect, it } from 'vitest';
import { forgetDraft, isDraftView, keepDraft, readDraft } from './authDraft';

beforeEach(() => sessionStorage.clear());

it('brings back the view and the username once', () => {
	keepDraft({ view: 'register', username: 'anna' });
	expect(readDraft()).toEqual({ view: 'register', username: 'anna' });
	forgetDraft();
	expect(readDraft()).toEqual({ view: 'login', username: '' });
});

it('starts with signing in if there is nothing usable', () => {
	sessionStorage.setItem('auth_draft', '{"view":"done","username":5}');
	expect(readDraft()).toEqual({ view: 'login', username: '' });
	sessionStorage.setItem('auth_draft', 'broken');
	expect(readDraft()).toEqual({ view: 'login', username: '' });
	expect(isDraftView('modules')).toBe(false);
});
