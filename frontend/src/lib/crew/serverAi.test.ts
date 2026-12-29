import { describe, expect, it } from 'vitest';
import type { ManageSetup } from './adminApi';
import { keyNote, modelUses, needsCode, signInUrl, spentPercent, type KeyFacts, type Preset } from './serverAi';

const key = (part: Partial<KeyFacts> = {}): KeyFacts => ({ limit: 10, limit_remaining: 7.5, limit_reset: '', is_free_tier: false, expires_at: '', page: '', ...part });
const now = new Date('2026-12-28T12:00:00Z');

describe('Eigenes OpenRouter-Konto', () => {
	it('führt zu OpenRouter und zurück', () => {
		const url = new URL(signInUrl({ challenge: 'c-_h', state: 's' }, 'https://beispiel.test'));
		expect(url.origin + url.pathname).toBe('https://openrouter.ai/auth');
		expect(Object.fromEntries(url.searchParams)).toEqual({
			code_challenge: 'c-_h', code_challenge_method: 'S256', key_label: 'Crew', limit: '10', callback_url: 'https://beispiel.test/crew/openrouter', state: 's'
		});
	});

	it('zeigt ohne Rückweg einen Code, die Kennung bleibt dann hier', () => {
		const url = new URL(signInUrl({ challenge: 'c', state: 'geheim' }, null));
		expect(url.searchParams.has('callback_url')).toBe(false);
		expect(url.href).not.toContain('geheim');
	});

	it('nimmt den Code, wo der Rückweg nicht geht oder ein Gespräch enden würde', () => {
		expect(needsCode({ platform: 'ios', standalone: true, app: false }, false)).toBe(true);
		expect(needsCode({ platform: 'ios', standalone: false, app: false }, false)).toBe(false);
		expect(needsCode({ platform: 'desktop', standalone: true, app: false }, false)).toBe(false);
		expect(needsCode({ platform: 'desktop', standalone: false, app: false }, true)).toBe(true);
		expect(needsCode({ platform: 'android', standalone: true, app: true }, false)).toBe(true);
	});

	it('sagt, wie es um den Schlüssel steht', () => {
		expect(keyNote(key(), now)).toEqual({ text: 'Noch 7,50 $ von 10,00 $ insgesamt.', warn: false });
		expect(keyNote(key({ limit_reset: 'monthly', expires_at: new Date(2027, 2, 1, 12).toISOString() }), now).text).toBe('Noch 7,50 $ von 10,00 $ im Monat. Er gilt bis 1. März.');
		expect(keyNote(key({ limit: null, limit_remaining: null }), now)).toMatchObject({ warn: false, text: expect.stringContaining('keine Obergrenze') });
	});

	it('warnt, wenn der Besitzer etwas tun muss', () => {
		expect(keyNote(key({ limit_remaining: 0 }), now)).toMatchObject({ warn: true, text: expect.stringContaining('aufgebraucht') });
		expect(keyNote(key({ is_free_tier: true }), now)).toMatchObject({ warn: true, text: expect.stringContaining('Guthaben') });
		expect(keyNote(key({ expires_at: '2026-12-01T00:00:00Z' }), now)).toMatchObject({ warn: true, text: expect.stringContaining('abgelaufen') });
	});

	it('sagt, wo ein Modell gebraucht wird, und lässt nur vergebene nicht gehen', () => {
		const agents = [{ model_id: 'sonnet', fallback_id: '', voice_model_id: 'haiku' }, { model_id: '', fallback_id: '', voice_model_id: '' }];
		const preset = (id: Preset['id'], model: string) => ({ id, model: { id: model } }) as Preset;
		const uses = modelUses({ agents } as ManageSetup, [preset('cheap', 'mistral'), preset('balanced', 'mistral'), preset('strong', 'sonnet')]);
		expect(Object.fromEntries(uses)).toEqual({
			sonnet: { text: 'in Gebrauch · „Stark“', fixed: true },
			haiku: { text: 'in Gebrauch', fixed: true },
			mistral: { text: '„Sparsam“ · „Ausgewogen“', fixed: false }
		});
	});

	it('rechnet das Budget in einen Balken um', () => {
		expect([spentPercent(0, 1), spentPercent(0.0001, 1), spentPercent(0.12, 1), spentPercent(3, 1), spentPercent(0.1, 0)]).toEqual([0, 1, 12, 100, 100]);
	});
});
