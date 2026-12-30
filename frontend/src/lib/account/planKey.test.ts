// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { b64 } from '../crypto/keySlots';
import { movePlanKey, newPass, openPass, openPlanKey, planKeyFor, type PlanKey } from './planKey';
import { keyProof, newAccountKey } from './secrets';

const newRaw = () => crypto.getRandomValues(new Uint8Array(32));

describe('Schlüssel eines Finanzplans', () => {
	it('öffnet sich nur mit dem Kontoschlüssel, für den er eingepackt wurde', async () => {
		const [raw, mine, other] = [newRaw(), await newAccountKey(), await newAccountKey()];
		const { proof, ...slot } = await planKeyFor(raw, mine);
		expect(proof).toBe(await keyProof(mine));
		expect(await openPlanKey(slot, [other, mine])).toEqual(raw);
		expect(await openPlanKey(slot, [other])).toBeNull();
		expect(JSON.stringify(slot)).not.toContain(b64(raw));
		// The server cannot pass it off as another one
		const swapped = await planKeyFor(newRaw(), mine);
		for (const lie of [{ ...slot, data_id: swapped.data_id }, { ...swapped, data_id: slot.data_id }, { ...slot, key_id: other.id }]) expect(await openPlanKey(lie, [mine, other])).toBeNull();
	});

	it('lässt mit einem Code herein, wie auch immer ihn jemand abtippt', async () => {
		const raw = newRaw(), { code, pass } = await newPass(raw, 1000);
		expect(code).toMatch(/^.{4}-.{4}-.{4}$/);
		expect(await openPass(pass, ` ${code.toLowerCase().replace(/-/g, ' ')} `)).toEqual(raw);
		for (const wrong of ['', '0000-0000-0000', code.slice(1)]) expect(await openPass(pass, wrong)).toBeNull();
		expect(JSON.stringify(pass)).not.toContain(code.slice(0, 4));
	});

	it('zieht auf einen neuen Kontoschlüssel um, wenn dieses Gerät den alten hat', async () => {
		const [raw, before, now, foreign] = [newRaw(), await newAccountKey(), await newAccountKey(), await newAccountKey()];
		const put = vi.fn<(plan: string, key: PlanKey) => Promise<void>>(async () => {});
		const slot = await planKeyFor(raw, before);
		await movePlanKey({ get: async () => ({ plan_id: 'plan', key: slot }), put }, before, now);
		expect([put.mock.calls[0][0], await openPlanKey(put.mock.calls[0][1], [now])]).toEqual(['plan', raw]);
		put.mockClear();
		await movePlanKey({ get: async () => ({ plan_id: '', key: null }), put }, before, now);
		await movePlanKey({ get: async () => ({ plan_id: 'plan', key: slot }), put }, foreign, now);
		expect(put).not.toHaveBeenCalled();
	});
});
