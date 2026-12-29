import { i18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Kredit } from '$lib/financePlan/model';

describe('Konto im Kredit-Panel', () => {
	afterEach(() => {
		i18n.loadAndActivate({ locale: 'de', messages: {} });
		vi.resetModules();
	});

	it('steht übersetzt im Feld und deutsch im Plan', async () => {
		i18n.loadAndActivate({ locale: 'en', messages: { [msg`Fixkostenkonto`.id]: 'Bills account', [msg`Sparkonto`.id]: 'Savings account' } });
		vi.resetModules();
		const { kreditAnfang, kreditLesen } = await import('./kreditEingabe');
		const e = kreditAnfang(null, '2027-01');
		expect(e.konto).toBe('Bills account');
		expect(kreditLesen(e).konto).toBe('Fixkostenkonto');
		expect(kreditLesen({ ...e, konto: ' Savings account ' }).konto).toBe('Sparkonto');
		expect(kreditLesen({ ...e, konto: 'Our account' }).konto).toBe('Our account');
		expect(kreditAnfang({ ...kreditLesen(e), id: 'k', konto: 'Sparkonto' } as Kredit, '2027-01').konto).toBe('Savings account');
	});
});
